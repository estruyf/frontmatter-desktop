import type { APIRoute } from 'astro';
import { clearSession } from '../../../server/session';

export const POST: APIRoute = (context) => {
  clearSession(context);
  return new Response(null, { status: 204 });
};
