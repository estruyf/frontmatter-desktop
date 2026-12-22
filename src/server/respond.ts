import type { APIContext } from 'astro';
import { ConfigError, NoConfigError } from '../core/config';
import { NewerDraftError } from './drafts';
import { ConflictError, GitHubError } from './github';
import { fingerprint, isExpired, mayUse, NO_ACCESS, readSession, type Session } from './session';

/** Shared shell of the API routes: a valid token in, a JSON answer or a readable error out. */
export async function withToken(context: APIContext, run: (token: string, query: URLSearchParams, user: string) => Promise<unknown>): Promise<Response> {
  const session = await readSession(context);
  // Without a login, renewing the session finds it out.
  if (!session?.login || isExpired(session)) {
    return refused(session);
  }
  // On every request, so that taking someone off the list works right away.
  if (!mayUse(session.login)) {
    return fail(403, NO_ACCESS);
  }
  try {
    const result = await run(session.token, new URL(context.request.url).searchParams, session.user);
    return result instanceof Response ? result : Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof ConflictError) {
      return Response.json({ error: e.message, conflicts: e.paths }, { status: 409 });
    }
    if (e instanceof NewerDraftError) {
      return Response.json({ error: e.message, draft: e.commit }, { status: 409 });
    }
    if (e instanceof BadRequest) {
      return fail(400, e.message);
    }
    if (e instanceof NoConfigError) {
      return Response.json({ error: e.message, setup: true }, { status: 422 });
    }
    if (e instanceof ConfigError) {
      return fail(422, e.message);
    }
    if (e instanceof GitHubError) {
      return e.status === 401 ? refused(session) : fail(e.status >= 500 ? 502 : e.status === 409 ? 422 : e.status, e.message);
    }
    console.error(e);
    return fail(500, 'Something went wrong on our side.');
  }
}

/** `stale` tells /api/auth/refresh which token to replace, in case another tab already did. */
const refused = async (session: Session | null) =>
  Response.json({ error: 'Your GitHub sign-in has expired.', stale: session ? await fingerprint(session.token) : undefined }, { status: 401 });

export class BadRequest extends Error {}
export const fail = (status: number, error: string) => Response.json({ error }, { status });

/** A Worker has 128 MB of memory, and a save is in there several times. */
const MAX_BYTES = 25_000_000;
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES) {
    throw new BadRequest('This save is too large. Upload fewer or smaller images.');
  }
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    throw new BadRequest('Invalid request.');
  }
  return body as Record<string, unknown>;
}

const NAME = /^[\w.-]{1,100}$/;
export function repoFrom(get: (name: string) => unknown): { owner: string; repo: string } {
  const owner = get('owner');
  const repo = get('repo');
  if (typeof owner !== 'string' || typeof repo !== 'string' || !NAME.test(owner) || !NAME.test(repo) || /^\.+$/.test(owner) || /^\.+$/.test(repo)) {
    throw new BadRequest('Unknown repository.');
  }
  return { owner, repo };
}

export function branchFrom(value: unknown): string {
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || !value || value.length > 250 || /[\x00-\x20~^:?*[\\]|\.\.|^\/|\/$/.test(value)) {
    throw new BadRequest('Unknown branch.');
  }
  return value;
}
