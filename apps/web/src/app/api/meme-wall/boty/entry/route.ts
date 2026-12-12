import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '@/lib/firebase-admin';
import { deleteObject, generateUploadUrl } from '@/lib/s3';
import { generateFileId, MAX_MEME_UPLOAD_SIZE } from '@myphoto/shared';
import { CAMPAIGN, campaignOpen } from '@/lib/boty-campaign';
import { myphotomyUserByEmail, verifyBotyToken } from '@/lib/boty-token';

export const dynamic = 'force-dynamic';

/**
 * "Moj Boty trenutak" entries from the Boty app. Auth: the Boty Firebase ID
 * token (lib/boty-token.ts); the entry belongs to the myphotomy.space account
 * with the same Google e-mail (posting needs one: NOT_REGISTERED otherwise).
 *
 *   GET                         -> {entries: [{id, status, roundId, likes, link, installLink}]}
 *   POST {caption, transcript, size, durationSec, consent: {adult, publish}}
 *                               -> {id, uploadUrl, link, installLink}   (the app PUTs the mp4 to uploadUrl)
 *   POST {action: 'networks', id, links: [https://...]}
 *                               -> {ok}   links of the author's own posts, for the +5 bonus (admin confirms)
 *   POST {action: 'cancel', id}  -> {ok}   the upload failed: remove the entry that is still waiting
 */

const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || 'https://myphotomy.space';
const links = (id: string) => ({
  link: `${ORIGIN}/meme/${id}`,
  installLink: `https://play.google.com/store/apps/details?id=app.boty&referrer=${encodeURIComponent(`mbt-${id}`)}`,
});

async function who(request: NextRequest) {
  const boty = await verifyBotyToken(request.headers.get('authorization'));
  if (!boty) return { error: NextResponse.json({ error: 'login', code: 'BOTY_LOGIN' }, { status: 401 }) };
  const user = await myphotomyUserByEmail(boty.email);
  if (!user) {
    return {
      error: NextResponse.json(
        {
          error: `Za učešće treba nalog na myphotomy.space sa istim Google nalogom (${boty.email}).`,
          code: 'NOT_REGISTERED',
          registerUrl: `${ORIGIN}/register`,
        },
        { status: 403 }
      ),
    };
  }
  return { boty, user };
}

function status(m: FirebaseFirestore.DocumentData): string {
  if (m.rejected) return 'odbijen';
  if (m.disqualified) return 'diskvalifikovan';
  return m.approved ? 'odobren' : 'ceka';
}

export async function GET(request: NextRequest) {
  const w = await who(request);
  if ('error' in w) return w.error;
  const snap = await db.collection('memes').where('campaign', '==', CAMPAIGN).where('authorId', '==', w.user.id).get();
  const entries = snap.docs
    .map((d) => {
      const m = d.data();
      return {
        id: d.id,
        status: status(m),
        reason: m.rejectedReason || m.disqualifiedReason || '',
        roundId: m.roundId || null,
        likes: m.likes || 0,
        submittedAt: m.submittedAt?.toDate?.()?.toISOString() || null,
        ...links(d.id),
      };
    })
    .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  return NextResponse.json({ entries, open: campaignOpen() });
}

export async function POST(request: NextRequest) {
  const w = await who(request);
  if ('error' in w) return w.error;
  const body = await request.json().catch(() => ({}));
  const userId = w.user.id;

  if (body.action === 'networks') {
    const ref = db.collection('memes').doc(String(body.id || ''));
    const m = (await ref.get()).data();
    if (!m || m.campaign !== CAMPAIGN || m.authorId !== userId) return NextResponse.json({ error: 'not found' }, { status: 404 });
    const list = (Array.isArray(body.links) ? body.links : [])
      .map((l: unknown) => String(l).trim())
      .filter((l: string) => /^https:\/\/\S{8,300}$/.test(l))
      .slice(0, 10);
    await ref.update({ networksProposed: list });
    return NextResponse.json({ ok: true, count: list.length });
  }

  if (body.action === 'cancel') {
    const ref = db.collection('memes').doc(String(body.id || ''));
    const m = (await ref.get()).data();
    if (!m || m.campaign !== CAMPAIGN || m.authorId !== userId || m.approved) return NextResponse.json({ error: 'not found' }, { status: 404 });
    const batch = db.batch();
    batch.delete(ref);
    if (m.size) batch.update(db.collection('users').doc(userId), { storageUsed: FieldValue.increment(-m.size) });
    await batch.commit();
    if (m.s3Key) await deleteObject(m.s3Key).catch((e) => console.warn('boty cancel: s3 delete failed', m.s3Key, e));
    return NextResponse.json({ ok: true });
  }

  if (!campaignOpen()) return NextResponse.json({ error: 'Kampanja još nije počela.', code: 'CAMPAIGN_CLOSED' }, { status: 403 });
  if (body.consent?.adult !== true || body.consent?.publish !== true) {
    return NextResponse.json({ error: 'Potrebna je saglasnost (18+ i objava videa).', code: 'CAMPAIGN_CONSENT' }, { status: 400 });
  }
  const duration = Number(body.durationSec);
  if (!(duration >= 20 && duration <= 65)) {
    return NextResponse.json({ error: 'Video treba da traje od 20 do 60 sekundi.', code: 'CAMPAIGN_DURATION' }, { status: 400 });
  }
  const size = Number(body.size);
  if (!Number.isInteger(size) || size <= 0 || size > MAX_MEME_UPLOAD_SIZE) {
    return NextResponse.json({ error: 'Video je prevelik.', code: 'CAMPAIGN_SIZE' }, { status: 413 });
  }
  const u = w.user.data;
  if ((u.storageUsed || 0) + size > (u.storageLimit || 0)) {
    return NextResponse.json(
      { error: 'Nemaš dovoljno prostora na myphotomy.space za ovaj video.', code: 'STORAGE_FULL' },
      { status: 403 }
    );
  }
  const waiting = await db.collection('memes').where('campaign', '==', CAMPAIGN).where('authorId', '==', userId).where('approved', '==', false).get();
  if (waiting.docs.some((d) => !d.data().rejected)) {
    return NextResponse.json({ error: 'Već imaš video koji čeka odobrenje.', code: 'CAMPAIGN_PENDING' }, { status: 409 });
  }

  const now = new Date();
  const id = generateFileId();
  const key = `memes/${userId}/${id}.mp4`;
  const { url: uploadUrl } = await generateUploadUrl(key, 'video/mp4', size);
  const caption = String(body.caption || '').trim().slice(0, 200) || 'Moj Boty trenutak';

  const batch = db.batch();
  batch.set(db.collection('memes').doc(id), {
    authorId: userId,
    authorName: u.displayName || 'Anonymous',
    caption,
    topText: '',
    bottomText: '',
    template: 'classic',
    fontSize: 32,
    mediaType: 'video',
    isPublic: false,
    likes: 0,
    dislikes: 0,
    shares: 0,
    views: 0,
    commentCount: 0,
    createdAt: now,
    updatedAt: now,
    s3Key: key,
    size,
    campaign: CAMPAIGN,
    approved: false,
    roundId: null,
    submittedAt: now,
    source: 'boty-app',
    botyUid: w.boty.botyUid,
    durationSec: Math.round(duration),
    consent: { adult: true, publish: true, months: 12, version: '2026-12', at: now },
    transcript: String(body.transcript || '').slice(0, 4000),
  });
  batch.update(db.collection('users').doc(userId), { storageUsed: FieldValue.increment(size) });
  await batch.commit();

  return NextResponse.json({ id, uploadUrl, ...links(id) });
}
