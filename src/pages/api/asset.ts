// One image, addressed by its blob sha: the URL names immutable content, so the browser may
// keep it for good. Served as an image only, and sandboxed because an SVG can carry script.

import type { APIRoute } from 'astro';
import { extname, isImage } from '../../core/paths';
import { readBlob } from '../../server/github';
import { BadRequest, repoFrom, withToken } from '../../server/respond';

const TYPES: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg' };

export const GET: APIRoute = (context) =>
  withToken(context, async (token, query) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    const sha = query.get('sha') ?? '';
    const path = query.get('path') ?? '';
    if (!/^[0-9a-f]{40}$/.test(sha) || !isImage(path)) {
      throw new BadRequest('This is not an image.');
    }
    const ext = extname(path);
    return new Response(await readBlob(token, owner, repo, sha), {
      headers: {
        'Content-Type': TYPES[ext] ?? `image/${ext}`,
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  });
