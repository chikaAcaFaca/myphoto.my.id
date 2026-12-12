import { createHash, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { signBody } from '@/lib/boty-reward';
import { CAMPAIGN } from '@/lib/boty-campaign';

export const dynamic = 'force-dynamic';

/**
 * POST /api/meme-wall/boty/install: the Boty server (boty/server/api/kampanja.php)
 * reports a new Boty account that installed via a contestant's personal link.
 * Body {memeId, installer: sha256(lowercase e-mail), at: ISO time}, signed like
 * the prizes: X-Boty-Timestamp + X-Boty-Signature (HMAC-SHA256, BOTY_REWARD_SECRET).
 *
 * Stored as memes/{memeId}/botyInstalls/{installer} (+10 votes, counted by
 * lib/boty-campaign.ts if `createdAt` is before the round ends). Only a hash of
 * the e-mail is received; the author's own install does not count.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.BOTY_REWARD_SECRET;
  if (!secret) return NextResponse.json({ error: 'not configured' }, { status: 503 });

  const body = await request.text();
  if (body.length > 2048) return NextResponse.json({ error: 'too large' }, { status: 413 });
  const ts = request.headers.get('x-boty-timestamp') || '';
  const sig = Buffer.from((request.headers.get('x-boty-signature') || '').toLowerCase());
  const want = Buffer.from(signBody(secret, ts, body));
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300 || sig.length !== want.length || !timingSafeEqual(sig, want)) {
    return NextResponse.json({ error: 'signature' }, { status: 401 });
  }

  let data: { memeId?: unknown; installer?: unknown; at?: unknown };
  try {
    data = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: 'json' }, { status: 400 });
  }
  const memeId = String(data.memeId || '');
  const installer = String(data.installer || '');
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(memeId) || !/^[a-f0-9]{64}$/.test(installer)) {
    return NextResponse.json({ error: 'fields' }, { status: 400 });
  }

  const ref = db.collection('memes').doc(memeId);
  const m = (await ref.get()).data();
  if (!m || m.campaign !== CAMPAIGN || m.rejected) return NextResponse.json({ error: 'meme' }, { status: 404 });
  // Not approved yet: the Boty server keeps the install and sends it again later.
  if (!m.approved) return NextResponse.json({ error: 'not approved yet' }, { status: 409 });

  const author = (await db.collection('users').doc(m.authorId).get()).data();
  const authorHash = author?.email ? createHash('sha256').update(String(author.email).toLowerCase()).digest('hex') : '';
  if (installer === authorHash) return NextResponse.json({ error: 'own install' }, { status: 409 });

  // Install time from the Boty server (a retried report keeps its real time), never in the future.
  const at = Date.parse(String(data.at || ''));
  const createdAt = new Date(Number.isFinite(at) ? Math.min(at, Date.now()) : Date.now());
  try {
    await ref.collection('botyInstalls').doc(installer).create({ createdAt });
  } catch (e: any) {
    if (e?.code !== 6) throw e; // already counted: fine
  }
  return NextResponse.json({ ok: true });
}
