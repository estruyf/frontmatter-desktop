import type { APIRoute } from 'astro';
import { loadSite, MAX_PAGES } from '../../server/github';
import { hasRunner } from '../../server/runner';
import { BadRequest, branchFrom, readBody, repoFrom, withToken } from '../../server/respond';

/** A POST, because the versions the browser still has don't fit in an address. */
export const POST: APIRoute = (context) =>
  withToken(context, async (token) => {
    const body = await readBody(context.request);
    const { owner, repo } = repoFrom((n) => body[n]);
    const known = body.known ?? [];
    if (!Array.isArray(known) || known.length > MAX_PAGES || !known.every((s) => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s))) {
      throw new BadRequest('Invalid request.');
    }
    const site = await loadSite(token, owner, repo, body.branch === undefined ? undefined : branchFrom(body.branch), new Set(known as string[]));
    return { ...site, runner: hasRunner() };
  });
