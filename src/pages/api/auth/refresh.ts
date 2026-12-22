import type { APIRoute } from 'astro';
import { fail } from '../../../server/respond';
import { AccessError, clearSession, fingerprint, readSession, requestTokens, TokenError } from '../../../server/session';

export const POST: APIRoute = async (context) => {
  const session = await readSession(context);
  if (!session?.refreshToken) {
    clearSession(context);
    return fail(401, 'Sign in again to continue.');
  }
  // Replace only the token that was refused: another tab may have refreshed, or signed in
  // again, while this one waited. The expiry time can't tell, as GitHub can refuse a token early.
  const { stale } = (await context.request.json().catch(() => ({}))) as { stale?: string };
  if (stale !== (await fingerprint(session.token))) {
    return Response.json({ renewed: false });
  }
  try {
    await requestTokens(context, { grant_type: 'refresh_token', refresh_token: session.refreshToken }, session);
    return Response.json({ renewed: true });
  } catch (e) {
    if (e instanceof AccessError) {
      clearSession(context);
      return fail(403, e.message);
    }
    if (e instanceof TokenError) {
      clearSession(context);
      return fail(401, 'Sign in again to continue.');
    }
    return fail(502, 'GitHub sign-in is unavailable. Try again in a moment.');
  }
};
