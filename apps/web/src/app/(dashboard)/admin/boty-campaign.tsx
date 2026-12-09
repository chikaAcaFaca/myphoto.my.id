'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { getIdToken } from '@/lib/firebase';

/** /admin section: "Moj Boty trenutak" (approve videos, jury, bonuses, votes). Data: /api/admin/boty. */

interface Entry {
  id: string;
  authorName: string;
  caption: string;
  transcript: string;
  videoUrl: string | null;
  posterUrl: string | null;
  roundId: string | null;
  likes: number;
  bonusNetworks: string[];
  networksProposed: string[];
  juryScore: number | null;
  jury: { score?: number; reasons?: string; by?: string } | null;
  disqualified: boolean;
  submittedAt: string | null;
}

interface Data {
  campaignStart: string | null;
  juryConfigured: boolean;
  pending: Entry[];
  current: { id: string; end: string; entries: Entry[] };
  previous: { id: string; settled: boolean; winners: { memeId: string; votes: number }[]; entries: Entry[] };
}

interface Vote {
  voterId: string;
  name: string;
  at: string | null;
  accountCreated: string | null;
  newAccount: boolean;
  void: boolean;
}

async function api(method: 'GET' | 'POST', body?: object, query = '') {
  const token = await getIdToken();
  const res = await fetch(`/api/admin/boty${query}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.ok ? res.json() : null;
}

export function BotyCampaignAdmin() {
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState('');
  const [votes, setVotes] = useState<{ id: string; list: Vote[] } | null>(null);

  const load = useCallback(async () => setData(await api('GET')), []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (action: string, id: string, extra: object = {}) => {
    setBusy(`${action}:${id}`);
    try {
      await api('POST', { action, id, ...extra });
      await load();
    } finally {
      setBusy('');
    }
  };

  const showVotes = async (id: string) => {
    const r = await api('GET', undefined, `?votes=${encodeURIComponent(id)}`);
    setVotes(r ? { id, list: r.votes } : null);
  };

  if (!data) return <Loader2 className="h-5 w-5 animate-spin" />;

  const card = (e: Entry, mode: 'pending' | 'round') => (
    <div key={e.id} className="rounded-lg border p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b>{e.authorName || e.id}</b>
        <span className="text-muted-foreground">
 {mode === 'round' ? `❤ ${e.likes} · mreže ${e.bonusNetworks.length}${e.networksProposed.length > e.bonusNetworks.length ? ` (predloženo ${e.networksProposed.length})` : ''}` : `poslato ${e.submittedAt?.slice(0, 16).replace('T', ' ') || ''}`}
        </span>
      </div>
      {e.videoUrl && (
        <video src={e.videoUrl} poster={e.posterUrl || undefined} controls preload="none" className="w-full max-w-xs rounded" />
      )}
      {e.caption && <div>„{e.caption}“</div>}
      {e.transcript && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">Titl</summary>
          <p className="whitespace-pre-wrap">{e.transcript}</p>
        </details>
      )}
      <div className="rounded bg-muted p-2">
        Žiri: <b>{e.juryScore ?? '—'}</b>/10 {e.jury?.by && <span className="text-muted-foreground">({e.jury.by})</span>}
        {e.jury?.reasons && <div className="text-muted-foreground">{e.jury.reasons}</div>}
        <div className="mt-1 flex flex-wrap gap-1">
          <button
            className="rounded border px-2 py-0.5"
            onClick={() => {
              const v = prompt('Ocena žirija 0-10', String(e.juryScore ?? 5));
              if (v !== null) act('jury', e.id, { score: Number(v), reasons: 'Ocena vlasnika' });
            }}
          >
            Promeni ocenu
          </button>
          {data.juryConfigured && (
            <button className="rounded border px-2 py-0.5" disabled={!!busy} onClick={() => act('rescore', e.id)}>
              Claude ponovo oceni
            </button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {mode === 'pending' ? (
          <>
            <button className="rounded bg-green-600 px-3 py-1 text-white" disabled={!!busy} onClick={() => act('approve', e.id)}>
              {busy === `approve:${e.id}` ? '…' : 'Odobri'}
            </button>
            <button
              className="rounded border px-3 py-1"
              disabled={!!busy}
              onClick={() => {
                const reason = prompt('Razlog odbijanja (vidi ga autor)');
                if (reason) act('reject', e.id, { reason });
              }}
            >
              Odbij
            </button>
          </>
        ) : (
          <>
            <button className="rounded border px-3 py-1" onClick={() => showVotes(e.id)}>
              Glasovi
            </button>
            <button
              className="rounded border px-3 py-1"
              onClick={() => {
                // Prefilled with what the author sent from the app; keep only posts that really exist.
                const v = prompt(
                  'Linkovi objava na drugim mrežama (jedan po redu, +5 glasova svaki). Proveri da objava postoji i ima #reklama.',
                  (e.bonusNetworks.length ? e.bonusNetworks : e.networksProposed).join('\n')
                );
                if (v !== null) act('networks', e.id, { links: v.split(/\s+/).filter(Boolean) });
              }}
            >
              Mreže (+5)
            </button>
            {!e.disqualified ? (
              <button
                className="rounded border border-red-500 px-3 py-1 text-red-600"
                onClick={() => {
                  const reason = prompt('Razlog diskvalifikacije');
                  if (reason) act('disqualify', e.id, { reason });
                }}
              >
                Diskvalifikuj
              </button>
            ) : (
              <span className="text-red-600">diskvalifikovan</span>
            )}
          </>
        )}
      </div>
      {votes?.id === e.id && (
        <div className="max-h-64 overflow-auto rounded border p-2">
          <div className="mb-1 text-muted-foreground">
            {votes.list.length} glasova, {votes.list.filter((v) => v.newAccount).length} sa novih naloga (napravljen manje od 2 dana pre glasa)
          </div>
          {votes.list.map((v) => (
            <div key={v.voterId} className={`flex justify-between gap-2 ${v.newAccount ? 'text-amber-600' : ''} ${v.void ? 'line-through' : ''}`}>
              <span>
                {v.name || v.voterId.slice(0, 8)} · {v.at?.slice(0, 16).replace('T', ' ')}
              </span>
              {!v.void && (
                <button
                  className="underline"
                  onClick={async () => {
                    await api('POST', { action: 'void-vote', id: e.id, voterId: v.voterId });
                    showVotes(e.id);
                  }}
                >
                  poništi
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <section className="space-y-4">
      <h2 className="font-semibold">Moj Boty trenutak</h2>
      <p className="text-sm text-muted-foreground">
        {data.campaignStart ? `Start: ${data.campaignStart.slice(0, 10)}` : 'Kampanja je ugašena (BOTY_CAMPAIGN_START nije postavljen).'}{' '}
        {data.juryConfigured ? 'Žiri: Claude (automatski).' : 'Žiri: nije podešen ANTHROPIC_API_KEY; neocenjeni dobijaju 5.'}
      </p>

      <h3 className="font-medium">Čeka odobrenje ({data.pending.length})</h3>
      <div className="grid gap-3 md:grid-cols-2">{data.pending.map((e) => card(e, 'pending'))}</div>

      <h3 className="font-medium">
        Runda {data.current.id} (do {data.current.end.slice(0, 16).replace('T', ' ')} UTC)
      </h3>
      <div className="grid gap-3 md:grid-cols-2">{data.current.entries.map((e) => card(e, 'round'))}</div>

      <h3 className="font-medium">
        Prethodna runda {data.previous.id} {data.previous.settled ? '· zatvorena' : '· čeka zatvaranje (24 h posle kraja)'}
      </h3>
      {data.previous.winners.length > 0 && (
        <p className="text-sm">Pobednici: {data.previous.winners.map((w) => `${w.memeId} (${w.votes})`).join(', ')}</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">{data.previous.entries.map((e) => card(e, 'round'))}</div>
    </section>
  );
}
