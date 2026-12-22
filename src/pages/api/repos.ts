import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getUser, listRepos } from '../../server/github';
import { withToken } from '../../server/respond';
import { githubWeb, readSession } from '../../server/session';

export const GET: APIRoute = (context) =>
  withToken(context, async (token) => {
    const [user, list, session] = await Promise.all([getUser(token), listRepos(token), readSession(context)]);
    return { user, ...list, expiresAt: session?.expiresAt, installUrl: `${githubWeb()}/apps/${env.GITHUB_APP_SLUG}/installations/new` };
  });
