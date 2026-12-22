// One image or video, addressed by its blob sha: the URL names immutable content, so the
// browser may keep it for good. Sandboxed, because an SVG can carry script.

import type { APIRoute } from 'astro';
import { extname, isMedia, isVideo } from '../../core/paths';
import { readBlob } from '../../server/github';
import { BadRequest, repoFrom, withToken } from '../../server/respond';

const TYPES: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg', mov: 'video/quicktime', m4v: 'video/mp4' };

export const GET: APIRoute = (context) =>
  withToken(context, async (token, query) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    const sha = query.get('sha') ?? '';
    const path = query.get('path') ?? '';
    if (!/^[0-9a-f]{40}$/.test(sha) || !isMedia(path)) {
      throw new BadRequest('This is not an image or a video.');
    }
    const ext = extname(path);
    return new Response((await readBlob(token, owner, repo, sha)).body, {
      headers: {
        'Content-Type': TYPES[ext] ?? `${isVideo(path) ? 'video' : 'image'}/${ext}`,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  });
