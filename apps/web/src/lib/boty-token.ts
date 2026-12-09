import { createPublicKey, verify } from 'crypto';
import { db } from '@/lib/firebase-admin';

/**
 * Sign-in from the Boty app. Boty uses its own Firebase project (boty-nknet),
 * so its ID tokens are checked here by hand (RS256, Google's public
 * certificates, aud/iss = the Boty project), the same way the Boty server does
 * (boty/server/api/lib.php currentUser()).
 *
 * The myphotomy.space account is then found by the verified Google e-mail:
 * posting needs a myphotomy.space account, so a Boty user without one gets
 * NOT_REGISTERED and is sent to sign up.
 */

const BOTY_PROJECT = process.env.BOTY_FIREBASE_PROJECT || 'boty-nknet';
const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certs: { at: number; keys: Record<string, string> } | null = null;

async function googleCerts(): Promise<Record<string, string>> {
  if (certs && Date.now() - certs.at < 60 * 60 * 1000) return certs.keys;
  const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`certs ${res.status}`);
  certs = { at: Date.now(), keys: await res.json() };
  return certs.keys;
}

const b64u = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export interface BotyIdentity {
  botyUid: string;
  email: string;
}

/** The verified Boty user from `Authorization: Bearer <Boty Firebase ID token>`, or null. */
export async function verifyBotyToken(header: string | null): Promise<BotyIdentity | null> {
  const m = /^Bearer\s+(\S+)$/.exec(header || '');
  if (!m) return null;
  const parts = m[1].split('.');
  if (parts.length !== 3) return null;
  try {
    const head = JSON.parse(b64u(parts[0]).toString('utf8'));
    const claims = JSON.parse(b64u(parts[1]).toString('utf8'));
    if (head.alg !== 'RS256') return null;
    const cert = (await googleCerts())[head.kid];
    if (!cert) return null;
    const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey(cert), b64u(parts[2]));
    if (!ok) return null;
    const now = Math.floor(Date.now() / 1000);
    if (
      claims.aud !== BOTY_PROJECT ||
      claims.iss !== `https://securetoken.google.com/${BOTY_PROJECT}` ||
      !(claims.exp > now - 60) ||
      !(claims.iat < now + 300) ||
      !claims.sub ||
      !claims.email ||
      claims.email_verified !== true
    ) {
      return null;
    }
    return { botyUid: String(claims.sub), email: String(claims.email) };
  } catch {
    return null;
  }
}

/** The myphotomy.space account with this e-mail (users doc id), or null if the person is not registered. */
export async function myphotomyUserByEmail(email: string): Promise<{ id: string; data: FirebaseFirestore.DocumentData } | null> {
  // Stored as the sign-in gave it; Google e-mails are normally lower case.
  for (const e of new Set([email, email.toLowerCase()])) {
    const snap = await db.collection('users').where('email', '==', e).limit(1).get();
    if (!snap.empty) return { id: snap.docs[0].id, data: snap.docs[0].data() };
  }
  return null;
}
