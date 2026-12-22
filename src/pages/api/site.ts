import type { APIRoute } from 'astro';
import { loadSite } from '../../server/github';
import { hasRunner } from '../../server/runner';
import { branchFrom, repoFrom, withToken } from '../../server/respond';

export const GET: APIRoute = (context) =>
  withToken(context, async (token, query) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    const site = await loadSite(token, owner, repo, query.has('branch') ? branchFrom(query.get('branch')) : undefined);
    return { ...site, runner: hasRunner() };
  });
