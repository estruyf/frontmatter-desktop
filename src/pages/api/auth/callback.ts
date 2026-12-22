import type { APIRoute } from 'astro';
import { AccessError, appOrigin, clearSession, requestTokens, STATE_COOKIE, TokenError } from '../../../server/session';

export const GET: APIRoute = async (context) => {
  const query = new URL(context.request.url).searchParams;
  const expected = context.cookies.get(STATE_COOKIE)?.value;
  context.cookies.delete(STATE_COOKIE, { path: '/' });
  const code = query.get('code');
  if (code && !query.has('state')) {
    // Straight from installing the app on GitHub. A code that was not asked for here is not
    // used, but signing in the normal way takes no more clicks.
    return context.redirect('/api/auth/login', 302);
  }
  if (query.get('error') === 'access_denied') {
    return context.redirect('/?error=cancelled', 302);
  }
  if (!code || !expected || query.get('state') !== expected) {
    return context.redirect('/?error=expired', 302);
  }
  try {
    await requestTokens(context, { code, redirect_uri: `${appOrigin(context)}/api/auth/callback` });
  } catch (e) {
    if (e instanceof AccessError) {
      clearSession(context);
      return context.redirect('/?error=access', 302);
    }
    console.error('Sign-in failed:', e instanceof Error ? e.message : e);
    const refused = e instanceof TokenError && ['incorrect_client_credentials', 'redirect_uri_mismatch'].includes(e.code ?? '');
    return context.redirect(refused ? `/?error=${e.code}` : '/?error=signin', 302);
  }
  return context.redirect('/app', 302);
};
