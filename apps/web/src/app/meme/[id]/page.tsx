import { Metadata } from 'next';
import { memeMediaUrls } from '@/lib/meme-video';
import Link from 'next/link';
import { db } from '@/lib/firebase-admin';
import { generateDownloadUrl } from '@/lib/s3';
import { initAdmin } from '@/lib/firebase-admin';
import MemeSocial from './meme-social';
import { SharedMemeFeed } from '@/components/meme-wall/shared-meme-feed';
import { getT } from '@/i18n/server';
import { isValidRef } from '@/lib/referral-link';
import { headers } from 'next/headers';
import { InstallAppButton } from '@/components/install/android-install';

interface MemePageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ref?: string; view?: string }>;
}

async function getMeme(id: string) {
  initAdmin();
  const doc = await db.collection('memes').doc(id).get();
  if (!doc.exists) return null;
  const data = doc.data()!;
  if (data.campaign && !data.approved) return null; // waiting for approval
  const { imageUrl, posterUrl } = await memeMediaUrls(data);
  return {
    id: doc.id,
    caption: data.caption || '',
    topText: data.topText || '',
    bottomText: data.bottomText || '',
    mediaType: (data.mediaType || 'image') as 'image' | 'video' | 'gif',
    imageUrl,
    posterUrl,
    authorName: data.authorName || 'Anonymous',
    authorId: data.authorId || '',
    likes: data.likes || 0,
    dislikes: data.dislikes || 0,
    shares: data.shares || 0,
    views: data.views || 0,
    commentCount: data.commentCount || 0,
    botyCampaign: data.campaign === 'boty',
  };
}

export async function generateMetadata({ params }: MemePageProps): Promise<Metadata> {
  const { id } = await params;
  const meme = await getMeme(id);
  const t = await getT();
  if (!meme) return { title: t('pages.meme.notFoundTitle') };
  const ogImage = meme.mediaType === 'video' ? meme.posterUrl : meme.imageUrl;
  return {
    title: `${meme.caption || 'Meme'} | MyPhoto MemeWall`,
    description: t('pages.meme.metaDescription', { caption: meme.caption }),
    openGraph: {
      title: meme.caption || 'MyPhoto Meme',
      description: t('pages.meme.ogDescription'),
      images: ogImage ? [{ url: ogImage, width: 800, height: 800 }] : [],
      type: 'article',
    },
    twitter: {
      card: 'summary_large_image',
      title: meme.caption || 'MyPhoto Meme',
      description: t('pages.meme.twitterDescription'),
      images: ogImage ? [ogImage] : [],
    },
  };
}

export default async function MemePage({ params, searchParams }: MemePageProps) {
  const { id } = await params;
  // Shared with ?ref=CODE: credit whoever shared the link, not the meme author.
  const { ref, view } = await searchParams;
  const ua = (await headers()).get('user-agent') || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const meme = await getMeme(id);
  const t = await getT();

  if (!meme) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'system-ui' }}>
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: 48 }}>404</h1>
          <p>{t('pages.meme.notFound')}</p>
          <a href="/" style={{ color: '#0ea5e9' }}>{t('pages.meme.goHome')}</a>
        </div>
      </div>
    );
  }

  // Default: the swipe-up Meme Wall feed starting at this meme (what people
  // opening a shared link expect). ?view=detail keeps the single-meme page
  // with comments.
  if (view !== 'detail') {
    return (
      <SharedMemeFeed
        first={{
          id: meme.id,
          caption: meme.caption,
          topText: meme.topText,
          bottomText: meme.bottomText,
          imageUrl: meme.imageUrl,
          mediaType: meme.mediaType,
          authorName: meme.authorName,
          authorId: meme.authorId,
          likes: meme.likes,
          commentCount: meme.commentCount,
        }}
        refCode={isValidRef(ref) ? ref : null}
        isIos={isIos}
      />
    );
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0f172a', color: '#fff', fontFamily: 'system-ui' }}>
      {/* Meme content */}
      <div style={{ maxWidth: 600, margin: '0 auto', padding: '20px 16px' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
          <a href="/" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 24 }}>☁️</span>
            <span style={{ color: '#0ea5e9', fontWeight: 700, fontSize: 20 }}>MyPhoto</span>
          </a>
          <span style={{ color: '#64748b', fontSize: 14 }}>MemeWall</span>
        </div>

        {/* Meme media */}
        {meme.imageUrl && (
          <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
            {meme.mediaType === 'video' ? (
              <video
                src={meme.imageUrl}
                poster={meme.posterUrl || undefined}
                controls
                loop
                playsInline
                style={{ width: '100%', display: 'block' }}
              />
            ) : (
              <img
                src={meme.imageUrl}
                alt={meme.caption}
                style={{ width: '100%', display: 'block' }}
              />
            )}
            {/* Video/gif memes aren't baked — overlay the meme text */}
            {meme.mediaType !== 'image' && (meme.topText || meme.bottomText) && (
              <>
                {meme.topText && (
                  <span style={{
                    position: 'absolute', top: 10, left: 0, right: 0, textAlign: 'center',
                    color: '#fff', fontFamily: 'Impact, Arial Black, sans-serif', fontWeight: 900,
                    fontSize: 32, textTransform: 'uppercase', padding: '0 8px',
                    textShadow: '2px 2px 0 #000, -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000',
                  }}>{meme.topText}</span>
                )}
                {meme.bottomText && (
                  <span style={{
                    position: 'absolute', bottom: 24, left: 0, right: 0, textAlign: 'center',
                    color: '#fff', fontFamily: 'Impact, Arial Black, sans-serif', fontWeight: 900,
                    fontSize: 32, textTransform: 'uppercase', padding: '0 8px',
                    textShadow: '2px 2px 0 #000, -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000',
                  }}>{meme.bottomText}</span>
                )}
              </>
            )}
          </div>
        )}

        {/* Caption */}
        <p style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>{meme.caption}</p>

        {/* Author & view count */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, color: '#94a3b8', fontSize: 14, marginBottom: 16 }}>
          {meme.authorId ? (
            <Link href={`/user/${meme.authorId}`} style={{ color: '#f97316', textDecoration: 'none', fontWeight: 600 }}>
              @{meme.authorName}
            </Link>
          ) : (
            <span>@{meme.authorName}</span>
          )}
          <span>👁️ {meme.views}</span>
        </div>

        {/* Reactions, share, comments (client-side) */}
        <MemeSocial
          memeId={meme.id}
          caption={meme.caption}
          initialLikes={meme.likes}
          initialDislikes={meme.dislikes}
          initialShares={meme.shares}
          initialCommentCount={meme.commentCount}
        />

        {/* "Moj Boty trenutak": vote = like; installing Boty from here gives the author +10 votes. */}
        {meme.botyCampaign && (
          <div style={{ background: '#0F1E3D', border: '2px solid #19C3B1', borderRadius: 16, padding: 16, marginBottom: 24, color: '#fff', textAlign: 'center' }}>
            <div style={{ fontWeight: 800 }}>🏆 Moj Boty trenutak</div>
            <p style={{ margin: '6px 0 10px', opacity: 0.9, fontSize: 14 }}>
              Glasaj lajkom ❤. Radiš u inostranstvu? Instaliraj Boty preko ovog linka i prijavi se: autoru videa to donosi +10 glasova.
            </p>
            <a
              href={`https://play.google.com/store/apps/details?id=app.boty&referrer=${encodeURIComponent(`mbt-${meme.id}`)}`}
              style={{ display: 'inline-block', background: '#19C3B1', color: '#0F1E3D', fontWeight: 800, padding: '10px 18px', borderRadius: 10, textDecoration: 'none' }}
            >
              Instaliraj Boty
            </a>{' '}
            <Link href="/moj-boty-trenutak" style={{ color: '#FFC93C', marginLeft: 8, fontSize: 14 }}>
              Pravila
            </Link>
          </div>
        )}

        {/* CTA */}
        <div style={{
          background: 'linear-gradient(135deg, #0ea5e9, #6366f1)',
          borderRadius: 16,
          padding: 24,
          textAlign: 'center',
          marginBottom: 24,
        }}>
          <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8, color: '#fff' }}>
            {t('pages.meme.ctaTitle')}
          </h2>
          <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.8)', marginBottom: 16 }}>
            {t('pages.meme.ctaText')}
          </p>
          <a
            href={`/register?ref=${isValidRef(ref) ? encodeURIComponent(ref) : `meme_${meme.id}`}`}
            style={{
              display: 'inline-block',
              backgroundColor: '#fff',
              color: '#0ea5e9',
              fontWeight: 700,
              padding: '12px 32px',
              borderRadius: 10,
              textDecoration: 'none',
              fontSize: 16,
            }}
          >
            {t('pages.meme.ctaButton')}
          </a>
        </div>

        {/* Get the Android app: people arrive here from a link shared on
            WhatsApp/Viber, usually on a phone. iPhone gets the web app hint. */}
        <div style={{
          backgroundColor: '#111214',
          border: '1px solid #2C2F36',
          borderRadius: 16,
          padding: 20,
          marginBottom: 24,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          textAlign: 'center',
        }}>
          <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#fff' }}>{t('pages.meme.appTitle')}</h3>
          <p style={{ fontSize: 14, color: '#A3A7B0', margin: 0 }}>{t('pages.meme.appText')}</p>
          {isIos ? (
            <p style={{ fontSize: 14, color: '#E8E8EA', margin: 0 }}>{t('pages.meme.iosHint')}</p>
          ) : (
            <InstallAppButton
              registerHref={`/register?ref=${isValidRef(ref) ? encodeURIComponent(ref) : `meme_${meme.id}`}`}
              style={{
                display: 'inline-block',
                alignSelf: 'center',
                backgroundColor: '#FF7A3D',
                color: '#111214',
                fontWeight: 700,
                padding: '14px 28px',
                borderRadius: 999,
                textDecoration: 'none',
                fontSize: 16,
              }}
            >
              {t('pages.meme.downloadAndroid')}
            </InstallAppButton>
          )}
          {!isIos && (
            <p style={{ fontSize: 12, color: '#A3A7B0', margin: 0 }}>{t('pages.meme.downloadHint')}</p>
          )}
        </div>

        {/* App features */}
        <div style={{
          backgroundColor: '#1e293b',
          borderRadius: 12,
          padding: 20,
          marginBottom: 24,
        }}>
          <h3 style={{ fontSize: 16, marginBottom: 12 }}>{t('pages.meme.featuresTitle')}</h3>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, color: '#94a3b8', fontSize: 14, lineHeight: 2 }}>
            <li>📸 {t('pages.meme.featBackup')}</li>
            <li>☁️ {t('pages.meme.featStorage')}</li>
            <li>🖼️ {t('pages.meme.featOriginal')}</li>
            <li>🎨 {t('pages.meme.featMeme')}</li>
            <li>👨‍👩‍👧‍👦 {t('pages.meme.featFamily')}</li>
            <li>🔒 {t('pages.meme.featPrivacy')}</li>
          </ul>
        </div>

        {/* Footer */}
        <div style={{ textAlign: 'center', color: '#475569', fontSize: 12, paddingBottom: 40 }}>
          <a href="/" style={{ color: '#0ea5e9' }}>myphotomy.space</a> · NKNET CONSULTING DOO
        </div>
      </div>
    </div>
  );
}
