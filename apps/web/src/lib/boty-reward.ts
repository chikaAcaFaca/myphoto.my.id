import { createHmac } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '@/lib/firebase-admin';

/**
 * Boty package prizes for the "Moj Boty trenutak" campaign, sent to the Boty
 * server (boty/server/api/nagrada.php). Boty (Firebase project boty-nknet) and
 * myphotomy.space (myphotomyid) are separate projects, so the Boty server finds
 * the account by Google e-mail; the uid sent is the myphotomy one, for the record.
 *
 * Outbox: every prize is first written to botyRewards/{key} (create() makes it
 * once only), then sent. Unsent prizes are retried by the daily cron, and the
 * Boty server ignores an id it has already applied.
 *
 * Env (server only, never in git): BOTY_REWARD_URL, BOTY_REWARD_SECRET.
 * The request carries X-Boty-Timestamp and
 * X-Boty-Signature = hex HMAC-SHA256(secret, `${timestamp}.${body}`).
 */

export type BotyPaket = 'basic' | 'premium';
const MAX_ATTEMPTS = 10;

export interface BotyReward {
  uid: string;
  email: string;
  paket: BotyPaket;
  dana: number;
  reason: string; // participation | round | month
  ref: string; // round id / month id / meme id
}

/** Queue a prize once (same key = same prize) and try to send it right away. */
export async function queueBotyReward(key: string, reward: BotyReward): Promise<'queued' | 'duplicate'> {
  const ref = db.collection('botyRewards').doc(key);
  try {
    await ref.create({ ...reward, status: 'pending', attempts: 0, createdAt: FieldValue.serverTimestamp() });
  } catch (e: any) {
    if (e?.code === 6 /* ALREADY_EXISTS */) return 'duplicate';
    throw e;
  }
  await sendReward(ref).catch((e) => console.error('boty reward send failed', key, e));
  return 'queued';
}

/** Retry prizes that were not delivered yet. Returns how many were sent. */
export async function sendPendingBotyRewards(): Promise<number> {
  const snap = await db.collection('botyRewards').where('status', '==', 'pending').limit(100).get();
  let sent = 0;
  for (const d of snap.docs) {
    if (await sendReward(d.ref).catch(() => false)) sent++;
  }
  return sent;
}

export function signBody(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

async function sendReward(ref: FirebaseFirestore.DocumentReference): Promise<boolean> {
  const url = process.env.BOTY_REWARD_URL;
  const secret = process.env.BOTY_REWARD_SECRET;
  if (!url || !secret) return false; // stays pending until the server is configured

  const r = (await ref.get()).data();
  if (!r || r.status !== 'pending') return false;

  const body = JSON.stringify({ id: ref.id, uid: r.uid, email: r.email, paket: r.paket, dana: r.dana, reason: r.reason, ref: r.ref });
  const ts = String(Math.floor(Date.now() / 1000));
  let error = '';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Boty-Timestamp': ts, 'X-Boty-Signature': signBody(secret, ts, body) },
      body,
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      await ref.update({ status: 'sent', sentAt: FieldValue.serverTimestamp(), attempts: FieldValue.increment(1) });
      return true;
    }
    error = `HTTP ${res.status}`;
  } catch (e: any) {
    error = String(e?.message || e).slice(0, 200);
  }
  const attempts = (r.attempts || 0) + 1;
  await ref.update({ attempts, lastError: error, status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending' });
  return false;
}
