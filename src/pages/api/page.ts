import type { APIRoute } from 'astro';
import { isSafePath, isWritablePath } from '../../core/paths';
import { readPage } from '../../server/github';
import { BadRequest, branchFrom, fail, repoFrom, withToken } from '../../server/respond';

export const GET: APIRoute = (context) =>
  withToken(context, async (token, query) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    const path = query.get('path') ?? '';
    if (!isWritablePath(path) && !(isSafePath(path) && /\.(json|ya?ml)$/i.test(path))) {
      throw new BadRequest('This file can not be opened here.');
    }
    return (await readPage(token, owner, repo, branchFrom(query.get('branch')), path)) ?? fail(404, 'This file no longer exists on GitHub.');
  });
