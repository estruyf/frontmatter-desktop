// One image or video, addressed by its blob sha: the URL names immutable content, so the
// browser may keep it for good. Sandboxed, because an SVG can carry script.

import type { APIRoute } from 'astro';
import { extname, isMedia, isVideo } from '../../core/paths';
import { env } from 'cloudflare:workers';
import { readBlob } from '../../server/github';
import { BadRequest, repoFrom, withToken } from '../../server/respond';

const TYPES: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg', mov: 'video/quicktime', m4v: 'video/mp4' };

/** Wide enough for a card on a sharp screen. One size, because each one counts separately. */
const SMALL = 640;
/** Below this, making it smaller gains little. Above, Cloudflare doesn't take it. */
const MIN_BYTES = 60_000;
const MAX_BYTES = 20_000_000;

/** A small version of a photo, or null when that is not possible: no Images binding, a file
 *  it can't read, or the free number of images for this month is used up. */
async function shrink(bytes: ArrayBuffer): Promise<ReadableStream<Uint8Array> | null> {
  if (!env.IMAGES || bytes.byteLength > MAX_BYTES) {
    return null;
  }
  try {
    const small = await env.IMAGES.input(new Response(bytes).body!).transform({ width: SMALL, fit: 'scale-down' }).output({ format: 'image/webp', quality: 75, anim: false });
    return small.response().body;
  } catch (e) {
    console.warn('An image could not be made smaller:', e instanceof Error ? e.message : e);
    return null;
  }
}

export const GET: APIRoute = (context) =>
  withToken(context, async (token, query) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    const sha = query.get('sha') ?? '';
    const path = query.get('path') ?? '';
    if (!/^[0-9a-f]{40}$/.test(sha) || !isMedia(path)) {
      throw new BadRequest('This is not an image or a video.');
    }
    const ext = extname(path);
    const blob = await readBlob(token, owner, repo, sha);
    let body: ReadableStream | ArrayBuffer | null = blob.body;
    let type = TYPES[ext] ?? `${isVideo(path) ? 'video' : 'image'}/${ext}`;
    let keep = 31536000;
    if (query.get('size') === 'small' && ext !== 'svg' && !isVideo(path)) {
      const bytes = await blob.arrayBuffer();
      const small = bytes.byteLength > MIN_BYTES ? await shrink(bytes) : null;
      body = small ?? bytes;
      type = small ? 'image/webp' : type;
      // The original in its place is for now; a small one may work tomorrow.
      keep = small || bytes.byteLength <= MIN_BYTES ? keep : 86400;
    }
    return new Response(body, {
      headers: {
        'Content-Type': type,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'Cache-Control': `private, max-age=${keep}, immutable`,
      },
    });
  });
