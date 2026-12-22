import type { APIRoute } from 'astro';
import { BadRequest, branchFrom, readBody, repoFrom, withToken } from '../../server/respond';
import { readSettingsInfo, saveSettings } from '../../server/settings';

export const GET: APIRoute = (context) =>
  withToken(context, async (token, query) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    return readSettingsInfo(token, owner, repo, query.has('branch') ? branchFrom(query.get('branch')) : undefined);
  });

export const POST: APIRoute = (context) =>
  withToken(context, async (token) => {
    const body = await readBody(context.request);
    const { owner, repo } = repoFrom((n) => body[n]);
    const { path, baseSha, text, message } = body;
    if (typeof path !== 'string' || typeof text !== 'string' || text.length > 1_000_000 || !(baseSha === null || (typeof baseSha === 'string' && /^[0-9a-f]{40}$/.test(baseSha)))) {
      throw new BadRequest('Invalid request.');
    }
    return saveSettings(token, owner, repo, branchFrom(body.branch), path, baseSha, text, (typeof message === 'string' && message.trim().slice(0, 2000)) || 'Update Front Matter settings');
  });
