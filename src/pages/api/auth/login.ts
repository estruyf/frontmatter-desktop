import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { appOrigin, cookieOptions, githubWeb, isClosed, STATE_COOKIE } from '../../../server/session';

export const GET: APIRoute = (context) => {
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return new Response('Sign-in is not set up yet: GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are missing. See the README.', { status: 500 });
  }
  if (isClosed()) {
    return new Response('Sign-in is closed: ALLOWED_USERS is not set, so nobody has access yet. See the README.', { status: 500 });
  }
  const state = crypto.randomUUID();
  context.cookies.set(STATE_COOKIE, state, cookieOptions(context, 600));
  // No scopes: a GitHub App's permissions are fixed on the app itself.
  const params = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: `${appOrigin(context)}/api/auth/callback`, state });
  return context.redirect(`${githubWeb()}/login/oauth/authorize?${params}`, 302);
};
