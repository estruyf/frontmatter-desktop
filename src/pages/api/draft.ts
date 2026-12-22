// Drafts of one page: open, save, remove. The branch they are on is worked out here, so a
// request can never name another one.

import type { APIRoute } from 'astro';
import { isUploadable, isWritablePath } from '../../core/paths';
import type { FileChange } from '../../core/types';
import { readDraft, removeDraft, saveDraft } from '../../server/drafts';
import { BadRequest, branchFrom, fail, readBody, repoFrom, withToken } from '../../server/respond';
import { isChange } from './commit';

const pageFrom = (path: unknown): string => {
  if (typeof path !== 'string' || !isWritablePath(path) || isUploadable(path)) {
    throw new BadRequest('This file can not have a draft.');
  }
  return path;
};
const commitFrom = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) {
    throw new BadRequest('Unknown draft.');
  }
  return value;
};

export const GET: APIRoute = (context) =>
  withToken(context, async (token, query) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    return (await readDraft(token, owner, repo, branchFrom(query.get('branch')), pageFrom(query.get('path')))) ?? fail(404, 'This draft no longer exists.');
  });

export const POST: APIRoute = (context) =>
  withToken(context, async (token) => {
    const body = await readBody(context.request);
    const { owner, repo } = repoFrom((n) => body[n]);
    const files = body.files as FileChange[];
    if (!Array.isArray(files) || files.length === 0 || files.length > 50 || !files.every(isChange) || new Set(files.map((f) => f.path)).size !== files.length) {
      throw new BadRequest('Invalid list of files.');
    }
    const [page, ...images] = files;
    pageFrom(page.path);
    if (typeof page.content !== 'string' || !images.every((i) => isWritablePath(i.path) && isUploadable(i.path) && i.baseSha === null && typeof i.base64 === 'string')) {
      throw new BadRequest('A draft is one page with its new images.');
    }
    return saveDraft(token, owner, repo, branchFrom(body.branch), page, images, body.known ? commitFrom(body.known) : null, typeof body.title === 'string' ? body.title : page.path);
  });

export const DELETE: APIRoute = (context) =>
  withToken(context, async (token) => {
    const body = await readBody(context.request);
    const { owner, repo } = repoFrom((n) => body[n]);
    await removeDraft(token, owner, repo, branchFrom(body.branch), pageFrom(body.path), commitFrom(body.known));
    return { ok: true };
  });
