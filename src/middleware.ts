// Security headers and the same-origin check for writes. The approach comes from
// worklog-web: script hashes are computed from the page actually being sent, so an Astro
// upgrade can't leave the policy out of date.

import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { secureUrl } from './core/access';

const INLINE = /<(script|style)([^>]*)>([\s\S]*?)<\/\1>/gi;
const DEV = import.meta.env.DEV;

async function hash(body: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
  return `'sha256-${btoa(String.fromCharCode(...digest))}'`;
}

async function policy(html: string, nonce: string): Promise<string> {
  const inline = { script: new Set<string>(), style: new Set<string>() };
  for (const [, tag, attributes, body] of html.matchAll(INLINE)) {
    if (!/\ssrc\s*=/i.test(attributes)) {
      inline[tag.toLowerCase() as 'script' | 'style'].add(body);
    }
  }
  const hashes = async (set: Set<string>) => (await Promise.all([...set].map(hash))).join(' ');
  return [
    "default-src 'self'",
    `script-src 'self' ${await hashes(inline.script)}`.trim(),
    // Vite injects styles at runtime in dev. In production only our own <style> elements
    // and the code editor's (by nonce) are allowed.
    DEV ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}' ${await hashes(inline.style)}`.trim(),
    "style-src-attr 'unsafe-inline'",
    // Vite waits in a worker for the dev server to come back.
    ...(DEV ? ["worker-src 'self' blob:"] : []),
    // Posts may show images from anywhere; blob: is an image waiting to be saved.
    "img-src 'self' https: data: blob:",
    "connect-src 'self'",
    "font-src 'self'",
    // The running site: on its own domain in production, on another port in development.
    `frame-src ${env.PREVIEW_HOST ? `https://*.${env.PREVIEW_HOST}` : env.RUNNER_URL ? 'http://localhost:* http://127.0.0.1:*' : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request } = context;
  const url = new URL(request.url);
  // The session cookie is only protected over https.
  const secure = env.RUNNER_URL ? null : secureUrl(request.url);
  if (secure) {
    return new Response(null, { status: 308, headers: { Location: secure } });
  }
  if (url.pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method)) {
    const origin = request.headers.get('origin');
    if (request.headers.get('sec-fetch-site') !== 'same-origin' && origin !== url.origin) {
      return Response.json({ error: 'Cross-site request refused.' }, { status: 403 });
    }
  }

  context.locals.nonce = crypto.randomUUID().replace(/-/g, '');
  const response = await next();
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('X-Frame-Options', 'DENY');
  if (url.protocol === 'https:') {
    headers.set('Strict-Transport-Security', 'max-age=15552000');
  }
  const init = { status: response.status, statusText: response.statusText, headers };

  if (!(headers.get('content-type') ?? '').includes('text/html')) {
    if (!headers.has('Content-Security-Policy')) {
      headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    }
    return new Response(response.body, init);
  }
  const html = await response.text();
  headers.set('Content-Security-Policy', await policy(html, context.locals.nonce));
  headers.delete('content-length');
  return new Response(html, init);
});
