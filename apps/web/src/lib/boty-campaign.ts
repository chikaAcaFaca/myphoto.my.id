import { FieldValue } from 'firebase-admin/firestore';
import { db } from '@/lib/firebase-admin';
import { notify } from '@/lib/inbox';
import { queueBotyReward } from '@/lib/boty-reward';
import { scoreEntry, scoreRound } from '@/lib/boty-jury';
import {
  EntryStats,
  JURY_GRACE_MS,
  PARTICIPATION_EVERY_DAYS,
  PRIZES,
  Round,
  ScoredEntry,
  monthRounds,
  nextRound,
  pickMonthWinner,
  pickRoundWinners,
  roundAt,
  roundForApproval,
  scoreEntries,
} from '@/lib/boty-campaign-rules';

/**
 * "Moj Boty trenutak" on the Meme Wall (rules: lib/boty-campaign-rules.ts).
 *
 * A campaign video is a meme with campaign: 'boty'. It is hidden
 * (isPublic: false, approved: false) until an admin approves it; approval
 * makes it public, puts it into a round (roundId) and gives the author one
 * month of Boty Basic (once per 90 days).
 *
 * Votes are the meme's likes given before the round ended (reaction docs keep
 * createdAt), so a like after the end does not change a result. Install
 * bonuses are docs in memes/{id}/botyInstalls with createdAt; the network
 * bonus is memes/{id}.bonusNetworks (links approved by an admin); the jury
 * score is memes/{id}.juryScore (0-10).
 *
 * The daily cron settles each round once, a day after it ends (time for the
 * jury), in order, because a prize nobody won moves to the next round.
 * Results: botyRounds/{roundId} and botyMonths/{yyyy-mm}.
 */

export const CAMPAIGN = 'boty';
const DAY = 24 * 60 * 60 * 1000;

/**
 * Start of the campaign (env BOTY_CAMPAIGN_START, e.g. 2027-01-01). Unset or
 * invalid = the campaign is off: no entries, nothing settled. Rounds that end
 * before the start are ignored, so they carry no unused prizes forward.
 */
export function campaignStart(): number | null {
  const ms = Date.parse(process.env.BOTY_CAMPAIGN_START || '');
  return Number.isFinite(ms) ? ms : null;
}

export function campaignOpen(now = Date.now()): boolean {
  const start = campaignStart();
  return start !== null && now >= start;
}

export function isCampaignMeme(data: FirebaseFirestore.DocumentData | undefined): boolean {
  return data?.campaign === CAMPAIGN;
}

/** Approve a pending campaign video: public, into a round, participation prize. */
export async function approveEntry(memeId: string, adminId: string): Promise<{ roundId: string } | { error: string }> {
  const ref = db.collection('memes').doc(memeId);
  const snap = await ref.get();
  const m = snap.data();
  if (!m || !isCampaignMeme(m)) return { error: 'not-campaign' };
  if (m.approved) return { roundId: m.roundId };
  if (m.rejected) return { error: 'rejected' };
  if (!campaignOpen()) return { error: 'campaign-closed' };

  // One video per person per round: the first round from now where the author has none.
  let round = roundForApproval(Date.now());
  for (;;) {
    const taken = await db
      .collection('memes')
      .where('campaign', '==', CAMPAIGN)
      .where('roundId', '==', round.id)
      .where('authorId', '==', m.authorId)
      .limit(1)
      .get();
    if (taken.empty) break;
    round = nextRound(round);
  }

  await ref.update({
    approved: true,
    isPublic: true,
    roundId: round.id,
    approvedAt: FieldValue.serverTimestamp(),
    approvedBy: adminId,
    // The wall's "new" boost and the round both start now.
    createdAt: new Date(),
  });

  await grantParticipation(m.authorId, memeId);
  // Jury score right away, so the owner can review it during the round.
  await scoreEntry(memeId).catch((e) => console.error('boty jury on approve failed', memeId, e));
  await notify(m.authorId, {
    type: 'system',
    memeId,
    text: `Tvoj Boty video je odobren i učestvuje u rundi ${round.id}. Podeli svoj link za glasanje! · Your Boty video is approved and in round ${round.id}. Share your voting link!`,
  });
  return { roundId: round.id };
}

export async function rejectEntry(memeId: string, adminId: string, reason: string): Promise<boolean> {
  const ref = db.collection('memes').doc(memeId);
  const m = (await ref.get()).data();
  if (!m || !isCampaignMeme(m) || m.approved) return false;
  // The subtitle text was only for the jury: a rejected entry does not keep it.
  await ref.update({ rejected: true, rejectedReason: reason.slice(0, 300), rejectedBy: adminId, isPublic: false, transcript: FieldValue.delete() });
  await notify(m.authorId, {
    type: 'system',
    memeId,
    text: `Tvoj Boty video nije odobren: ${reason.slice(0, 200)} · Your Boty video was not approved.`,
  });
  return true;
}

async function grantParticipation(uid: string, memeId: string) {
  const userRef = db.collection('users').doc(uid);
  const user = (await userRef.get()).data();
  if (!user?.email) return;
  const last = user.botyParticipationAt?.toDate?.() as Date | undefined;
  if (last && Date.now() - last.getTime() < PARTICIPATION_EVERY_DAYS * DAY) return;
  await userRef.update({ botyParticipationAt: FieldValue.serverTimestamp() });
  await queueBotyReward(`entry-${memeId}`, {
    uid,
    email: user.email,
    ...PRIZES.participation,
    reason: 'participation',
    ref: memeId,
  });
}

/** Votes, bonuses and jury score of every approved entry of a round. */
export async function roundStats(round: Round): Promise<EntryStats[]> {
  const snap = await db
    .collection('memes')
    .where('campaign', '==', CAMPAIGN)
    .where('roundId', '==', round.id)
    .get();
  const out: EntryStats[] = [];
  for (const d of snap.docs) {
    const m = d.data();
    if (!m.approved || m.rejected || m.disqualified || !m.authorId) continue;
    // Voided votes live apart from the reactions (botyVoids/{voterId} or inst-{installer}),
    // so un-liking and liking again cannot bring a voided vote back.
    const voids = new Set((await d.ref.collection('botyVoids').get()).docs.map((v) => v.id));
    const likes = (await d.ref.collection('reactions').where('type', '==', 'like').get()).docs.filter(
      (r) => r.id !== m.authorId && !voids.has(r.id) && r.data().createdAt?.toDate?.() < round.end
    ).length;
    const installs = (await d.ref.collection('botyInstalls').get()).docs.filter(
      (r) => !voids.has(`inst-${r.id}`) && r.data().createdAt?.toDate?.() < round.end
    ).length;
    const networks = Array.isArray(m.bonusNetworks) ? m.bonusNetworks.length : 0;
    const jury = typeof m.juryScore === 'number' ? m.juryScore : null;
    out.push({ memeId: d.id, authorId: m.authorId, likes, installs, networks, jury });
  }
  return out;
}

/** Settle every round and month that is due, in order. Idempotent. */
export async function settleBotyCampaign(now = Date.now()): Promise<Record<string, number>> {
  const summary: Record<string, number> = {};
  const start = campaignStart();
  if (start === null || now < start) return summary;
  const add = (k: string) => (summary[k] = (summary[k] || 0) + 1);
  const thisMonth = roundAt(now).month;
  const prev = roundAt(new Date(now).setUTCDate(0)).month; // last day of the previous month
  for (const month of [prev, thisMonth]) {
    const rounds = monthRounds(month).filter((r) => r.end.getTime() > start);
    if (!rounds.length) continue;
    for (const round of rounds) {
      if (round.end.getTime() + JURY_GRACE_MS > now) break; // later rounds are not due either
      add(`boty-round-${await settleRound(round, start)}`);
    }
    if (rounds[rounds.length - 1].end.getTime() + JURY_GRACE_MS <= now) {
      add(`boty-month-${await settleMonth(month)}`);
    }
  }
  return summary;
}

async function settleRound(round: Round, start: number): Promise<'settled' | 'already' | 'no-winner' | 'failed'> {
  const ref = db.collection('botyRounds').doc(round.id);
  try {
    if ((await ref.get()).exists) return 'already';
    await scoreRound(round.id).catch((e) => console.error('boty jury before settle failed', round.id, e));

    // Slots: this round's prize plus any that earlier rounds of the month did not give out.
    let carryIn = 0;
    const excluded = new Set<string>();
    const before = monthRounds(round.month)
      .slice(0, round.index - 1)
      .filter((r) => r.end.getTime() > start);
    if (before.length) {
      const earlier = await db.getAll(...before.map((r) => db.collection('botyRounds').doc(r.id)));
      const last = earlier[earlier.length - 1].data();
      if (!last) return 'failed'; // the previous round is not settled yet
      carryIn = last.carryOut || 0;
      for (const e of earlier) for (const w of e.data()?.winners || []) excluded.add(w.authorId);
    }

    const scored = scoreEntries(await roundStats(round));
    const slots = 1 + carryIn;
    const winners = pickRoundWinners(scored, slots, excluded);
    const isLastOfMonth = nextRound(round).month !== round.month;
    const carryOut = isLastOfMonth ? 0 : slots - winners.length; // unused prizes lapse at month end

    // Prizes first (idempotent per key), then the round is marked settled: if queueing fails,
    // the round stays open and the next cron run tries again, so no winner loses a prize.
    for (const w of winners) await queuePrize(w, 'round', round.id);
    await ref.create({
      month: round.month,
      start: round.start,
      end: round.end,
      entries: scored,
      winners: winners.map((w) => ({ memeId: w.memeId, authorId: w.authorId, votes: w.votes, score: w.score })),
      carryIn,
      carryOut,
      settledAt: FieldValue.serverTimestamp(),
    });

    for (const w of winners) await tellWinner(w, 'round', round.id);
    return winners.length ? 'settled' : 'no-winner';
  } catch (e: any) {
    if (e?.code === 6) return 'already'; // a parallel run settled it
    console.error('boty round settle failed', round.id, e);
    return 'failed';
  }
}

async function settleMonth(month: string): Promise<'settled' | 'already' | 'no-winner' | 'failed'> {
  const ref = db.collection('botyMonths').doc(month);
  try {
    if ((await ref.get()).exists) return 'already';
    const start = campaignStart() ?? 0;
    const due = monthRounds(month).filter((r) => r.end.getTime() > start);
    const rounds = await db.getAll(...due.map((r) => db.collection('botyRounds').doc(r.id)));
    if (rounds.some((r) => !r.exists)) return 'failed'; // wait until every round is settled
    const all: ScoredEntry[] = rounds.flatMap((r) => (r.data()!.entries || []) as ScoredEntry[]);
    const winner = pickMonthWinner(all);
    if (winner) await queuePrize(winner, 'month', month);
    await ref.create({
      winner: winner ? { memeId: winner.memeId, authorId: winner.authorId, votes: winner.votes } : null,
      entries: all.length,
      settledAt: FieldValue.serverTimestamp(),
    });
    if (!winner) return 'no-winner';
    await tellWinner(winner, 'month', month);
    return 'settled';
  } catch (e: any) {
    if (e?.code === 6) return 'already';
    console.error('boty month settle failed', month, e);
    return 'failed';
  }
}

async function queuePrize(w: ScoredEntry, kind: 'round' | 'month', ref: string) {
  const user = (await db.collection('users').doc(w.authorId).get()).data();
  // The Boty server finds the account by e-mail; without one the prize cannot be delivered.
  if (!user?.email) {
    console.warn('boty prize: author has no e-mail', w.authorId, kind, ref);
    return;
  }
  await queueBotyReward(`${kind}-${ref}-${w.memeId}`, { uid: w.authorId, email: user.email, ...PRIZES[kind], reason: kind, ref });
}

/** Inbox message to the winner; best effort (the prize is already queued). */
async function tellWinner(w: ScoredEntry, kind: 'round' | 'month', ref: string) {
  const what =
    kind === 'round'
      ? { sr: `pobednik runde ${ref}: 3 meseca Boty Premium`, en: `winner of round ${ref}: 3 months of Boty Premium` }
      : { sr: `pobednik meseca ${ref}: godinu dana Boty Premium`, en: `winner of the month ${ref}: a year of Boty Premium` };
  await notify(w.authorId, {
    type: 'system',
    memeId: w.memeId,
    text: `Čestitamo! Tvoj Boty video je ${what.sr} (${w.votes} glasova). · Congratulations! Your Boty video is the ${what.en} (${w.votes} votes).`,
  }).catch((e) => console.error('boty winner notify failed', w.memeId, e));
}
