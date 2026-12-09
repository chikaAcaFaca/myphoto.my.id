import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { memeMediaUrls } from '@/lib/meme-video';
import { CAMPAIGN, campaignOpen } from '@/lib/boty-campaign';
import { MIN_VOTES, roundAt } from '@/lib/boty-campaign-rules';

export const dynamic = 'force-dynamic';

/**
 * GET /api/meme-wall/boty: "Moj Boty trenutak" for the public: the current
 * round with its entries by likes (live, before bonuses and jury) and the
 * winners of the last settled round. Public, cached for a minute.
 */
export async function GET() {
  if (!campaignOpen()) {
    return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'public, s-maxage=300' } });
  }
  const now = Date.now();
  const round = roundAt(now);
  const previous = roundAt(round.start.getTime() - 1);

  const snap = await db.collection('memes').where('campaign', '==', CAMPAIGN).where('roundId', '==', round.id).get();
  const entries = await Promise.all(
    snap.docs
      .filter((d) => d.data().approved && !d.data().disqualified)
      .map(async (d) => {
        const m = d.data();
        const { posterUrl } = await memeMediaUrls(m).catch(() => ({ posterUrl: null as string | null }));
        return { id: d.id, authorName: m.authorName || '', caption: m.caption || '', posterUrl, likes: m.likes || 0 };
      })
  );
  entries.sort((a, b) => b.likes - a.likes);

  const settled = (await db.collection('botyRounds').doc(previous.id).get()).data();
  const lastWinners = await Promise.all(
    (settled?.winners || []).map(async (w: { memeId: string; authorId: string; votes: number }) => {
      const u = (await db.collection('users').doc(w.authorId).get()).data();
      return { memeId: w.memeId, displayName: u?.displayName || '', votes: w.votes };
    })
  );

  return NextResponse.json(
    { active: true, round: { id: round.id, index: round.index, endsAt: round.end.toISOString() }, minVotes: MIN_VOTES, entries, lastRound: previous.id, lastWinners },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120' } }
  );
}
