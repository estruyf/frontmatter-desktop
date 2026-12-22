import type { APIRoute } from 'astro';
import { isImage, isSafePath, isWritablePath } from '../../core/paths';
import type { FileChange } from '../../core/types';
import { openSite, saveSite } from '../../server/github';
import { BadRequest, branchFrom, repoFrom, withToken } from '../../server/respond';

const MAX_BYTES = 40_000_000;

export const POST: APIRoute = (context) =>
  withToken(context, async (token) => {
    if (Number(context.request.headers.get('content-length') ?? 0) > MAX_BYTES) {
      throw new BadRequest('This save is too large. Upload fewer or smaller images.');
    }
    const body = (await context.request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      throw new BadRequest('Invalid request.');
    }
    const { owner, repo } = repoFrom((n) => body[n]);
    const files = body.files as FileChange[];
    if (!Array.isArray(files) || files.length === 0 || files.length > 50 || !files.every(isChange) || new Set(files.map((f) => f.path)).size !== files.length) {
      throw new BadRequest('Invalid list of files.');
    }
    const branch = branchFrom(body.branch);
    // Data files can have any name, so only the ones named in the site's settings count.
    const others = files.filter((f) => !isWritablePath(f.path) && !(f.remove && isImage(f.path)));
    if (others.length > 0) {
      const { config } = await openSite(token, owner, repo, branch);
      if (!others.every((f) => !f.remove && typeof f.content === 'string' && config.dataFiles.some((d) => d.file === f.path))) {
        throw new BadRequest(`“${others[0].path}” can not be saved from here.`);
      }
    }
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    return saveSite(token, owner, repo, branch, files, message || 'Update content');
  });

const isChange = (f: FileChange) =>
  !!f &&
  isSafePath(f.path) &&
  (isWritablePath(f.path) || isImage(f.path) || /\.(json|ya?ml)$/i.test(f.path)) &&
  (f.baseSha === null || /^[0-9a-f]{40}$/.test(f.baseSha)) &&
  (f.remove === true ? f.baseSha !== null && f.content === undefined && f.base64 === undefined : (typeof f.content === 'string') !== (typeof f.base64 === 'string'));
