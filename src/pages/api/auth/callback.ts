import type { APIRoute } from 'astro';
import { AccessError, appOrigin, clearSession, requestTokens, STATE_COOKIE } from '../../../server/session';

export const GET: APIRoute = async (context) => {
  const query = new URL(context.request.url).searchParams;
  const expected = context.cookies.get(STATE_COOKIE)?.value;
  context.cookies.delete(STATE_COOKIE, { path: '/' });
  const code = query.get('code');
  if (!code || !expected || query.get('state') !== expected) {
    // Also where "Cancel" on GitHub's page ends up.
    return context.redirect('/?error=signin', 302);
  }
  try {
    await requestTokens(context, { code, redirect_uri: `${appOrigin(context)}/api/auth/callback` });
  } catch (e) {
    if (e instanceof AccessError) {
      clearSession(context);
      return context.redirect('/?error=access', 302);
    }
    console.error('Sign-in failed:', e instanceof Error ? e.message : e);
    return context.redirect('/?error=signin', 302);
  }
  return context.redirect('/app', 302);
};
