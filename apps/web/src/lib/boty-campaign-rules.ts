/**
 * "Moj Boty trenutak" campaign: the pure rules (no Firebase), so they can be
 * checked on their own. The Firestore side lives in lib/boty-campaign.ts.
 *
 * Rules approved by the owner (Boty repo, docs/kampanja-moj-boty-trenutak.md):
 * - A month has 10 rounds of 3 days (UTC): days 1-3, 4-6, ... 25-27, and the
 *   10th round runs from day 28 to the end of the month.
 * - Votes = likes from signed-in accounts (one per account, the author's own
 *   like does not count) + 10 per new Boty install via the personal link
 *   + 5 per extra network where the author posted the video.
 * - A round winner needs at least 25 confirmed votes (likes + installs; the
 *   self-reported network bonus does not count toward the minimum). If nobody
 *   qualifies, the prize moves to the next round of the same month.
 * - Score = 70% votes (relative to the round's best) + 30% jury (0-10).
 * - Nobody wins two rounds in the same month.
 * - Month winner = most votes over the month's rounds (same minimum).
 */

const DAY = 24 * 60 * 60 * 1000;

export const ROUNDS_PER_MONTH = 10;
export const ROUND_DAYS = 3;
export const MIN_VOTES = 25;
export const VOTE_WEIGHT = 0.7;
export const JURY_WEIGHT = 0.3;
export const INSTALL_VOTES = 10;
export const NETWORK_VOTES = 5;
/** Used for every entry the jury has not scored, so it does not tilt the result. */
export const JURY_NEUTRAL = 5;
/** The round is settled this long after it ends, so the jury has time to score. */
export const JURY_GRACE_MS = DAY;
/** An approved video joins the current round only if at least this much of it is left. */
export const MIN_ROUND_LEFT_MS = DAY;

export const PRIZES = {
  participation: { paket: 'basic', dana: 30 },
  round: { paket: 'premium', dana: 90 },
  month: { paket: 'premium', dana: 365 },
} as const;
/** Participation Basic at most once per this many days per account. */
export const PARTICIPATION_EVERY_DAYS = 90;

export interface Round {
  id: string; // 2026-12-r01
  month: string; // 2026-12
  index: number; // 1..10
  start: Date;
  end: Date; // exclusive
}

const pad = (n: number) => String(n).padStart(2, '0');

export function monthId(year: number, month0: number): string {
  return `${year}-${pad(month0 + 1)}`;
}

export function roundOf(year: number, month0: number, index: number): Round {
  const start = new Date(Date.UTC(year, month0, 1 + ROUND_DAYS * (index - 1)));
  const end =
    index < ROUNDS_PER_MONTH
      ? new Date(start.getTime() + ROUND_DAYS * DAY)
      : new Date(Date.UTC(year, month0 + 1, 1));
  const month = monthId(year, month0);
  return { id: `${month}-r${pad(index)}`, month, index, start, end };
}

export function roundAt(ms: number): Round {
  const d = new Date(ms);
  const index = Math.min(ROUNDS_PER_MONTH, Math.floor((d.getUTCDate() - 1) / ROUND_DAYS) + 1);
  return roundOf(d.getUTCFullYear(), d.getUTCMonth(), index);
}

export function parseRoundId(id: string): Round | null {
  const m = /^(\d{4})-(\d{2})-r(\d{2})$/.exec(id);
  if (!m) return null;
  const index = Number(m[3]);
  const month0 = Number(m[2]) - 1;
  if (index < 1 || index > ROUNDS_PER_MONTH || month0 < 0 || month0 > 11) return null;
  return roundOf(Number(m[1]), month0, index);
}

export function nextRound(r: Round): Round {
  if (r.index < ROUNDS_PER_MONTH) return roundOf(r.start.getUTCFullYear(), r.start.getUTCMonth(), r.index + 1);
  return roundOf(r.end.getUTCFullYear(), r.end.getUTCMonth(), 1);
}

export function monthRounds(month: string): Round[] {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: ROUNDS_PER_MONTH }, (_, i) => roundOf(y, m - 1, i + 1));
}

/** The round an entry approved at `ms` joins (the next one if this one is nearly over). */
export function roundForApproval(ms: number): Round {
  const r = roundAt(ms);
  return r.end.getTime() - ms >= MIN_ROUND_LEFT_MS ? r : nextRound(r);
}

export interface EntryStats {
  memeId: string;
  authorId: string;
  likes: number;
  installs: number;
  networks: number;
  jury: number | null; // 0..10
}

export interface ScoredEntry extends EntryStats {
  votes: number;
  confirmed: number;
  score: number;
}

export function votesOf(e: EntryStats): number {
  return e.likes + INSTALL_VOTES * e.installs + NETWORK_VOTES * e.networks;
}

export function confirmedOf(e: EntryStats): number {
  return e.likes + INSTALL_VOTES * e.installs;
}

export function scoreEntries(entries: EntryStats[]): ScoredEntry[] {
  const max = Math.max(0, ...entries.map(votesOf));
  return entries
    .map((e) => {
      const votes = votesOf(e);
      const jury = Math.min(10, Math.max(0, e.jury ?? JURY_NEUTRAL));
      const score = VOTE_WEIGHT * (max ? votes / max : 0) + JURY_WEIGHT * (jury / 10);
      return { ...e, votes, confirmed: confirmedOf(e), score: Math.round(score * 10000) / 10000 };
    })
    .sort((a, b) => b.score - a.score || b.votes - a.votes || a.memeId.localeCompare(b.memeId));
}

/**
 * Up to `slots` winners: qualified entries by score, one per author, skipping
 * authors who already won a round this month.
 */
export function pickRoundWinners(scored: ScoredEntry[], slots: number, excludedAuthors: Set<string>): ScoredEntry[] {
  const out: ScoredEntry[] = [];
  const taken = new Set(excludedAuthors);
  for (const e of scored) {
    if (out.length >= slots) break;
    if (e.confirmed < MIN_VOTES || taken.has(e.authorId)) continue;
    taken.add(e.authorId);
    out.push(e);
  }
  return out;
}

/** Month winner: most votes over all the month's entries (same minimum). */
export function pickMonthWinner(entries: ScoredEntry[]): ScoredEntry | null {
  let best: ScoredEntry | null = null;
  for (const e of entries) {
    if (e.confirmed < MIN_VOTES) continue;
    if (!best || e.votes > best.votes || (e.votes === best.votes && e.score > best.score)) best = e;
  }
  return best;
}
