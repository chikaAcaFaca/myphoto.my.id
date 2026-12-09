'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

/**
 * /moj-boty-trenutak: rules (as approved by the owner, Boty repo
 * docs/kampanja-moj-boty-trenutak.md) and the live round leaderboard.
 * Serbian first: the campaign is for Serbian-speaking workers abroad.
 */

interface BotyRound {
  active: boolean;
  round?: { id: string; index: number; endsAt: string };
  minVotes?: number;
  entries?: { id: string; authorName: string; caption: string; posterUrl: string | null; likes: number }[];
  lastRound?: string;
  lastWinners?: { memeId: string; displayName: string; votes: number }[];
}

const C = { teal: '#19C3B1', navy: '#0F1E3D', yellow: '#FFC93C' };

const RULES: Array<[string, string]> = [
  ['Ko može', 'Punoletni (18+) korisnici Boty aplikacije sa nalogom na myphotomy.space.'],
  ['Video', '20 do 60 sekundi, snimljen u Boty aplikaciji sa Boty titlom. Tvoje lice i tvoj glas: šta si uradio uz Boty i koliko si zadovoljan.'],
  ['Saglasnost', 'Kvačicom dozvoljavaš NKNET-u da 12 meseci objavljuje video (lik i glas) na svojim profilima (Instagram, TikTok, YouTube, myphotomy.space). Saglasnost možeš povući; tada skidamo video.'],
  ['Odobrenje', 'Video pregledamo za najviše 24 sata pre ulaska u rundu. Odobren video donosi 1 mesec Boty Basic (najviše jednom u 3 meseca).'],
  ['Runde', '3 dana, 10 rundi mesečno. Jedan video po osobi po rundi. Ko pobedi, ne može ponovo da pobedi u istom mesecu.'],
  ['Glasanje', 'Glas je lajk na Meme Wall-u, jedan po nalogu, uz prijavu. Tvoj sopstveni lajk se ne računa. Računaju se lajkovi dati pre kraja runde.'],
  ['Bonus', 'Nova osoba koja preko tvog ličnog linka instalira Boty i prijavi se: +10 glasova. Svaka dodatna mreža na kojoj sam objaviš video (uz oznaku #reklama): +5.'],
  ['Rezultat', '70% glasovi + 30% žiri (iskrenost, kvalitet, korisna priča). Žiri je automatski (Claude, AI), a vlasnik može da ispravi ocenu. Za pobedu treba bar 25 potvrđenih glasova; inače nagrada prelazi u sledeću rundu istog meseca.'],
  ['Nagrade', 'Pobednik runde: 3 meseca Boty Premium. Pobednik meseca (najviše glasova u mesecu): godinu dana Boty Premium. Nagrade nisu zamenljive za novac.'],
  ['Fer igra', 'Ne brojimo koliko si ljudi pozvao. Ne šalji poruke na veliko: najbolje deluju Viber status, grupe i Story. Glasove sa lažnih ili tek napravljenih naloga poništavamo, a video možemo da diskvalifikujemo.'],
  ['Privatnost', 'Boty ne čuva tvoje razgovore. Video i titl koji sam pošalješ u takmičenje čuvamo dok traje saglasnost.'],
];

export function BotyContest() {
  const [r, setR] = useState<BotyRound | null>(null);
  useEffect(() => {
    fetch('/api/meme-wall/boty')
      .then((res) => (res.ok ? res.json() : null))
      .then(setR)
      .catch(() => {});
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: C.navy, color: '#fff', fontFamily: 'system-ui' }}>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '32px 16px' }}>
        <h1 style={{ fontSize: 30, fontWeight: 800, margin: 0 }}>🏆 Moj Boty trenutak</h1>
        <p style={{ opacity: 0.85, marginTop: 8 }}>
          Ispričaj u kratkom videu kako ti je Boty pomogao u inostranstvu. Prijatelji glasaju lajkom, a najbolji dobijaju Boty Premium.
        </p>

        <section style={{ marginTop: 24, padding: 16, borderRadius: 12, border: `2px solid ${C.teal}` }}>
          {!r ? (
            <p style={{ margin: 0, opacity: 0.8 }}>Učitavam…</p>
          ) : !r.active ? (
            <p style={{ margin: 0 }}>Takmičenje još nije počelo. Uskoro!</p>
          ) : (
            <>
              <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>
                Runda {r.round!.index}/10 · do {new Date(r.round!.endsAt).toLocaleString('sr-Latn-RS', { dateStyle: 'medium', timeStyle: 'short' })}
              </h2>
              <p style={{ margin: '0 0 12px', opacity: 0.8, fontSize: 14 }}>
                Redosled po lajkovima. Konačni rezultat uključuje bonuse i žiri (30%), a za pobedu treba bar {r.minVotes} glasova.
              </p>
              {r.entries!.length === 0 && <p style={{ margin: 0 }}>Još nema videa u ovoj rundi. Budi prvi!</p>}
              <ol style={{ margin: 0, paddingLeft: 20 }}>
                {r.entries!.map((e) => (
                  <li key={e.id} style={{ marginBottom: 6 }}>
                    <Link href={`/meme/${e.id}`} style={{ color: C.yellow, fontWeight: 700 }}>
                      {e.authorName || 'video'}
                    </Link>{' '}
                    {e.caption && <span style={{ opacity: 0.8 }}>„{e.caption.slice(0, 60)}“</span>} · {e.likes} ❤
                  </li>
                ))}
              </ol>
              {r.lastWinners!.length > 0 && (
                <p style={{ marginTop: 12, marginBottom: 0 }}>
                  Pobednici prošle runde:{' '}
                  {r.lastWinners!.map((w) => (
                    <Link key={w.memeId} href={`/meme/${w.memeId}`} style={{ color: '#fff', textDecoration: 'underline', marginRight: 8 }}>
                      {w.displayName || 'pobednik'} ({w.votes})
                    </Link>
                  ))}
                </p>
              )}
            </>
          )}
        </section>

        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 20 }}>Kako se učestvuje</h2>
          <ol style={{ paddingLeft: 20, lineHeight: 1.6 }}>
            <li>Registruj se na myphotomy.space (istim Google nalogom kao u Boty-ju).</li>
            <li>U Boty aplikaciji snimi video poruku i dodirni „🏆 Učestvuj“.</li>
            <li>Kad odobrimo video, dobiješ lični link: podeli ga na Viber statusu, u grupama i na Story-ju.</li>
          </ol>
        </section>

        <section style={{ marginTop: 24 }}>
          <h2 style={{ fontSize: 20 }}>Pravila</h2>
          <dl style={{ margin: 0 }}>
            {RULES.map(([k, v]) => (
              <div key={k} style={{ marginBottom: 12 }}>
                <dt style={{ fontWeight: 700, color: C.teal }}>{k}</dt>
                <dd style={{ margin: 0, opacity: 0.9 }}>{v}</dd>
              </div>
            ))}
          </dl>
          <p style={{ fontSize: 13, opacity: 0.7 }}>
            Organizator: NKnet Consulting. Boty se prodaje po jasno prikazanoj ceni i nije zamena za naknadu za posredovanje pri zapošljavanju.
          </p>
        </section>

        <Link href="/meme-wall" style={{ color: C.teal, fontWeight: 700 }}>
          ← Nazad na Meme Wall
        </Link>
      </div>
    </div>
  );
}
