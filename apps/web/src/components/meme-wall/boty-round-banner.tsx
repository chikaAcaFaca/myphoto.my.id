'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useI18n } from '@/i18n/client';

interface BotyRound {
  active: boolean;
  round: { id: string; index: number; endsAt: string };
  entries: { id: string; authorName: string; likes: number }[];
  lastWinners: { memeId: string; displayName: string; votes: number }[];
}

/** "Moj Boty trenutak" strip on the Meme Wall: current round, top 3, link to the rules. */
export function BotyRoundBanner() {
  const { locale } = useI18n();
  const sr = locale === 'sr';
  const [r, setR] = useState<BotyRound | null>(null);

  useEffect(() => {
    fetch('/api/meme-wall/boty')
      .then((res) => (res.ok ? res.json() : null))
      .then(setR)
      .catch(() => {});
  }, []);

  if (!r?.active) return null;
  const hours = Math.max(0, Math.round((new Date(r.round.endsAt).getTime() - Date.now()) / 3600000));
  const left = hours >= 24 ? `${Math.round(hours / 24)} ${sr ? 'dana' : 'days'}` : `${hours} h`;

  return (
    <div
      style={{
        display: 'block', maxWidth: 560, margin: '12px auto 0', padding: '12px 16px', borderRadius: 12,
        background: '#0F1E3D', color: '#fff', fontSize: 14, lineHeight: 1.45, textAlign: 'center', border: '2px solid #19C3B1',
      }}
    >
      <div style={{ fontWeight: 800, fontSize: 15 }}>
        🏆 {sr ? 'Moj Boty trenutak' : 'My Boty moment'} · {sr ? 'runda' : 'round'} {r.round.index}/10 · {sr ? 'još' : ''} {left}
        {!sr && ' left'}
      </div>
      <div style={{ opacity: 0.9 }}>
        {sr
          ? 'Video iz Boty aplikacije, glas = lajk. Pobednik runde: 3 meseca Boty Premium.'
          : 'A video from the Boty app, a vote = a like. Round winner: 3 months of Boty Premium.'}
      </div>
      {r.entries.length > 0 && (
        <div style={{ marginTop: 6 }}>
          {r.entries.slice(0, 3).map((e, i) => (
            <span key={e.id} style={{ marginRight: 10 }}>
              {['🥇', '🥈', '🥉'][i]}{' '}
              <Link href={`/meme/${e.id}`} style={{ color: '#FFC93C', fontWeight: 700 }}>
                {e.authorName || (sr ? 'video' : 'video')}
              </Link>{' '}
              ({e.likes} ❤)
            </span>
          ))}
        </div>
      )}
      {r.lastWinners.length > 0 && (
        <div style={{ marginTop: 4, opacity: 0.9 }}>
          {sr ? 'Prošla runda: ' : 'Last round: '}
          {r.lastWinners.map((w) => (
            <Link key={w.memeId} href={`/meme/${w.memeId}`} style={{ color: '#fff', textDecoration: 'underline', marginRight: 6 }}>
              {w.displayName || (sr ? 'pobednik' : 'winner')}
            </Link>
          ))}
        </div>
      )}
      <Link href="/moj-boty-trenutak" style={{ display: 'inline-block', marginTop: 6, color: '#19C3B1', fontWeight: 700 }}>
        {sr ? 'Pravila i rang lista →' : 'Rules and leaderboard →'}
      </Link>
    </div>
  );
}
