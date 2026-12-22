// The session is one encrypted, httpOnly cookie holding the GitHub tokens. Nothing is kept
// on the server and no token reaches the browser's scripts.
//
// GitHub App user tokens live 8 hours and are renewed with a single-use refresh token, so
// exactly one place may refresh: POST /api/auth/refresh, which the client calls under a
// lock. Other routes answer 401 and let the client do that.

import type { APIContext } from 'astro';
import { env } from 'cloudflare:workers';
import { isAllowed } from '../core/access';
import { getUser } from './github';

const SESSION_COOKIE = 'fm_session';
export const STATE_COOKIE = 'fm_oauth_state';

export interface Session {
  token: string;
  /** Epoch ms; absent when the app has token expiry turned off. */
  expiresAt?: number;
  refreshToken?: string;
  /** GitHub's id for the person: it stays the same when they change their login. */
  user: string;
  /** Their login, as of the last sign-in or renewal. Missing in sessions from before it was kept. */
  login?: string;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  error?: string;
  error_description?: string;
}

const encoder = new TextEncoder();

async function key(purpose = 'session'): Promise<CryptoKey> {
  const secret = await crypto.subtle.importKey('raw', encoder.encode(env.GITHUB_CLIENT_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encoder.encode(`frontmatter-web ${purpose}`) },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encrypt(value: unknown, purpose?: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(purpose), encoder.encode(JSON.stringify(value))));
  const bytes = [...iv, ...data];
  return btoa(bytes.map((b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function decrypt<T>(value: string, purpose?: string): Promise<T | null> {
  try {
    const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await key(purpose), bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}

/** A site's variables, kept by the browser in a form only this server can read, and only
 *  for the same person and site. */
export const seal = (value: Record<string, string>, owner: string) => encrypt(value, `variables ${owner}`);
export const unseal = (value: string, owner: string) => decrypt<Record<string, string>>(value, `variables ${owner}`);

/** A name nobody can guess, made from something they might know. */
export async function secretName(text: string, length: number): Promise<string> {
  const mac = await crypto.subtle.importKey('raw', encoder.encode(`${env.GITHUB_CLIENT_SECRET} names`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', mac, encoder.encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, length);
}

export async function readSession(context: Pick<APIContext, 'cookies'>): Promise<Session | null> {
  const value = context.cookies.get(SESSION_COOKIE)?.value;
  const session = value ? await decrypt<Session>(value) : null;
  return session?.user ? session : null;
}

export async function writeSession(context: APIContext, session: Session, maxAge: number): Promise<void> {
  context.cookies.set(SESSION_COOKIE, await encrypt(session), cookieOptions(context, maxAge));
}

// Only a computer running the app for itself has a runner address; see scripts/app.mjs.
const isLocal = () => !!env.RUNNER_URL;
export const mayUse = (login: string) => isAllowed(env.ALLOWED_USERS, login, isLocal());
/** Online without a list: nobody can get in, which the owner should hear about. */
export const isClosed = () => !isLocal() && !env.ALLOWED_USERS?.trim();

export const clearSession = (context: APIContext) => context.cookies.delete(SESSION_COOKIE, { path: '/' });
export const hasSession = (context: Pick<APIContext, 'cookies'>) => context.cookies.has(SESSION_COOKIE);
export const isExpired = (s: Session) => s.expiresAt !== undefined && s.expiresAt <= Date.now() + 5_000;

/** Names a token without revealing it, so the client can say which one was refused. */
export async function fingerprint(token: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
  return Array.from(hash.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** `Secure` can't be set over http: Safari drops such cookies even on localhost. */
export const cookieOptions = (context: APIContext, maxAge: number) => ({
  httpOnly: true,
  secure: new URL(context.request.url).protocol === 'https:',
  sameSite: 'lax' as const,
  path: '/',
  maxAge,
});

export const appOrigin = (context: APIContext) => env.APP_BASE_URL?.replace(/\/$/, '') || new URL(context.request.url).origin;
export const githubWeb = () => env.GITHUB_WEB_URL?.replace(/\/$/, '') || 'https://github.com';

/** Exchange an OAuth code or a refresh token, and store the result. `known` is the session
 *  being renewed. */
export async function requestTokens(context: APIContext, grant: Record<string, string>, known?: Session): Promise<Session> {
  const res = await fetch(`${githubWeb()}/login/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, ...grant }),
  });
  if (res.status === 404) {
    // GitHub knows no app with this client ID.
    throw new TokenError('Unknown client ID.', 'incorrect_client_credentials');
  }
  if (!res.ok) {
    throw new Error(`GitHub sign-in is unavailable (${res.status}).`);
  }
  const data = (await res.json()) as TokenResponse;
  if (!data.access_token) {
    throw new TokenError(data.error_description ?? data.error ?? 'unknown error', data.error);
  }
  // Asked again on every renewal, because a login can change hands. The old refresh token is
  // used up by now, so when GitHub doesn't answer the session goes on with what it knew.
  const person = await getUser(data.access_token).catch((e) => {
    if (!known?.login) {
      throw e;
    }
    return { id: known.user, login: known.login };
  });
  if (!mayUse(person.login)) {
    throw new AccessError();
  }
  const session: Session = {
    user: person.id,
    login: person.login,
    token: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
  };
  await writeSession(context, session, data.refresh_token_expires_in ?? data.expires_in ?? 60 * 60 * 24 * 30);
  return session;
}

export const NO_ACCESS = 'This GitHub account is not on the list of people who can use this app.';
export class AccessError extends Error {
  constructor() {
    super(NO_ACCESS);
  }
}

/** GitHub refused the grant, so retrying is pointless. */
export class TokenError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}
