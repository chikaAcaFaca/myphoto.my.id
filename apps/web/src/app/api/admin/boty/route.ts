import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '@/lib/firebase-admin';
import { verifyAuthWithRateLimit } from '@/lib/auth-utils';
import { memeMediaUrls } from '@/lib/meme-video';
import { CAMPAIGN, approveEntry, campaignStart, rejectEntry } from '@/lib/boty-campaign';
import { juryConfigured, scoreEntry } from '@/lib/boty-jury';
import { roundAt } from '@/lib/boty-campaign-rules';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * /admin "Moj Boty trenutak": entries waiting for approval, the current and
 * last round, jury scores, network bonuses, voided votes.
 *
 * Callers: the owner (users.role === 'admin', Firebase token), or an external
 * jury agent (e.g. a scheduled Claude task) with `Authorization: Bearer
 * $BOTY_JURY_SECRET`, which may only list entries and set jury scores.
 */
async function caller(request: NextRequest): Promise<{ id: string; jury: boolean } | NextResponse> {
  const secret = process.env.BOTY_JURY_SECRET;
  const header = request.headers.get('authorization') || '';
  if (secret && header.startsWith('Bearer ')) {
    const a = Buffer.from(header.slice(7));
    const b = Buffer.from(secret);
    if (a.length === b.length && timingSafeEqual(a, b)) return { id: 'jury-agent', jury: true };
  }
  const auth = await verifyAuthWithRateLimit(request, 'api');
  if (!auth.success) return auth.response;
  const me = (await db.collection('users').doc(auth.userId).get()).data();
  if (me?.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return { id: auth.userId, jury: false };
}

async function entryJson(d: FirebaseFirestore.DocumentSnapshot) {
  const m = d.data()!;
  const { imageUrl, posterUrl } = await memeMediaUrls(m).catch(() => ({ imageUrl: null, posterUrl: null }));
  return {
    id: d.id,
    authorId: m.authorId,
    authorName: m.authorName || '',
    caption: m.caption || '',
    transcript: m.transcript || '',
    videoUrl: imageUrl,
    posterUrl,
    roundId: m.roundId || null,
    approved: !!m.approved,
    likes: m.likes || 0,
    bonusNetworks: m.bonusNetworks || [],
    networksProposed: m.networksProposed || [],
    juryScore: typeof m.juryScore === 'number' ? m.juryScore : null,
    jury: m.jury ? { ...m.jury, at: m.jury.at?.toDate?.()?.toISOString?.() || null } : null,
    disqualified: !!m.disqualified,
    submittedAt: m.submittedAt?.toDate?.()?.toISOString() || null,
  };
}

/**
 * GET: pending entries + entries of the current and previous round.
 * GET ?votes=<memeId> (owner only): the likes on one entry, with a flag on
 * accounts created shortly before they voted (possible fake accounts).
 */
export async function GET(request: NextRequest) {
  const who = await caller(request);
  if (who instanceof NextResponse) return who;

  const votesOf = new URL(request.url).searchParams.get('votes');
  if (votesOf) {
    if (who.jury) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const memeRef = db.collection('memes').doc(votesOf);
    const [likes, voidSnap, installSnap] = await Promise.all([
      memeRef.collection('reactions').where('type', '==', 'like').get(),
      memeRef.collection('botyVoids').get(),
      memeRef.collection('botyInstalls').get(),
    ]);
    const voids = new Set(voidSnap.docs.map((v) => v.id));
    const users = likes.size ? await db.getAll(...likes.docs.map((r) => db.collection('users').doc(r.id))) : [];
    const votes = likes.docs.map((r, i) => {
      const at = r.data().createdAt?.toDate?.() as Date | undefined;
      const u = users[i]?.data();
      const created = u?.createdAt?.toDate?.() as Date | undefined;
      const newAccount = !u || (!!created && !!at && at.getTime() - created.getTime() < 2 * 24 * 60 * 60 * 1000);
      return {
        voterId: r.id,
        name: u?.displayName || '',
        at: at?.toISOString() || null,
        accountCreated: created?.toISOString() || null,
        newAccount,
        void: voids.has(r.id),
      };
    });
    // Installs via the personal link (+10 each): the Boty server only knows a hash of the e-mail.
    // Many in a short time are worth a look; they can be voided like likes (voterId "inst-<hash>").
    for (const d of installSnap.docs) {
      const at = d.data().createdAt?.toDate?.() as Date | undefined;
      votes.push({
        voterId: `inst-${d.id}`,
        name: `instalacija (+10) ${d.id.slice(0, 6)}`,
        at: at?.toISOString() || null,
        accountCreated: at?.toISOString() || null,
        newAccount: true,
        void: voids.has(`inst-${d.id}`),
      });
    }
    return NextResponse.json({ votes, newAccounts: votes.filter((v) => v.newAccount).length });
  }

  const now = Date.now();
  const current = roundAt(now);
  const previous = roundAt(current.start.getTime() - 1);
  const [pending, cur, prev] = await Promise.all([
    db.collection('memes').where('campaign', '==', CAMPAIGN).where('approved', '==', false).get(),
    db.collection('memes').where('campaign', '==', CAMPAIGN).where('roundId', '==', current.id).get(),
    db.collection('memes').where('campaign', '==', CAMPAIGN).where('roundId', '==', previous.id).get(),
  ]);
  const settled = (await db.collection('botyRounds').doc(previous.id).get()).data();

  return NextResponse.json({
    campaignStart: campaignStart() ? new Date(campaignStart()!).toISOString() : null,
    juryConfigured: juryConfigured(),
    pending: await Promise.all(pending.docs.filter((d) => !d.data().rejected).map(entryJson)),
    current: { id: current.id, end: current.end.toISOString(), entries: await Promise.all(cur.docs.map(entryJson)) },
    previous: {
      id: previous.id,
      settled: !!settled,
      winners: settled?.winners || [],
      entries: await Promise.all(prev.docs.map(entryJson)),
    },
  });
}

/**
 * POST { action, id, ... }
 *   approve | reject {reason} | jury {score, reasons?} | rescore
 *   networks {links: string[]} | disqualify {reason} | void-vote {voterId}
 * The jury agent may only use `jury`.
 */
export async function POST(request: NextRequest) {
  const who = await caller(request);
  if (who instanceof NextResponse) return who;
  const body = await request.json().catch(() => ({}));
  const id = String(body.id || '');
  const ref = db.collection('memes').doc(id);
  const m = id ? (await ref.get()).data() : undefined;
  if (!m || m.campaign !== CAMPAIGN) return NextResponse.json({ error: 'not found' }, { status: 404 });
  if (who.jury && body.action !== 'jury') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  switch (body.action) {
    case 'approve':
      return NextResponse.json(await approveEntry(id, who.id));
    case 'reject':
      return NextResponse.json({ ok: await rejectEntry(id, who.id, String(body.reason || 'ne ispunjava pravila')) });
    case 'jury': {
      const score = Number(body.score);
      if (!Number.isFinite(score) || score < 0 || score > 10) return NextResponse.json({ error: 'score 0-10' }, { status: 400 });
      // A score the owner set by hand wins over any agent.
      if (who.jury && m.jury?.by === 'admin') return NextResponse.json({ ok: false, reason: 'set by admin' });
      await ref.update({
        juryScore: Math.round(score * 10) / 10,
        jury: { score, reasons: String(body.reasons || '').slice(0, 1000), by: who.jury ? 'agent' : 'admin', at: new Date() },
      });
      return NextResponse.json({ ok: true });
    }
    case 'rescore':
      return NextResponse.json({ result: await scoreEntry(id, true) });
    case 'networks': {
      const links = (Array.isArray(body.links) ? body.links : [])
        .map((l: unknown) => String(l).trim())
        .filter((l: string) => /^https:\/\/\S+$/.test(l))
        .slice(0, 10);
      await ref.update({ bonusNetworks: links });
      return NextResponse.json({ ok: true, count: links.length });
    }
    case 'disqualify':
      await ref.update({ disqualified: true, disqualifiedReason: String(body.reason || '').slice(0, 300) });
      return NextResponse.json({ ok: true });
    case 'void-vote': {
      const voter = String(body.voterId || '');
      if (!voter) return NextResponse.json({ error: 'voterId' }, { status: 400 });
      // Kept apart from the reaction, so un-liking and liking again cannot undo it.
      await ref.collection('botyVoids').doc(voter.slice(0, 128)).set({ voidedBy: who.id, voidedAt: FieldValue.serverTimestamp() });
      return NextResponse.json({ ok: true });
    }
    default:
      return NextResponse.json({ error: 'action' }, { status: 400 });
  }
}
