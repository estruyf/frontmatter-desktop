// Running a site: start and stop it, keep its files in step with the editor, run scripts.
// The browser never talks to the runner itself; the workspace is always the signed-in
// person's own.

import type { APIRoute } from 'astro';
import { join } from '../../../core/paths';
import { BadRequest, branchFrom, fail, repoFrom, withToken } from '../../../server/respond';
import { GitHubError } from '../../../server/github';
import { callRunner, hasRunner, previewUrl, siteSources, workspaceId } from '../../../server/runner';
import { seal, unseal } from '../../../server/session';

const text = (v: unknown, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;

const answer = async (res: Response) => {
  const raw = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(raw);
  } catch {
    // Not from the runner but from the platform, for example when a machine can't start.
    console.error('Runner:', res.status, raw.slice(0, 500));
    throw new GitHubError('The machine for this site could not be started. Try again in a moment.', 502);
  }
  if (!res.ok) {
    throw new BadRequest(text(body.error) || 'The machine for this site refused this.');
  }
  return body;
};

export const GET: APIRoute = (context) =>
  withToken(context, async (_token, query, user) => {
    const { owner, repo } = repoFrom((n) => query.get(n));
    const id = await workspaceId(user, owner, repo, branchFrom(query.get('branch')));
    if (!hasRunner()) {
      return fail(404, 'Running sites is not set up.');
    }
    switch (context.params.action) {
      case 'status': {
        const status = await answer(await callRunner(id, `status?after=${Number(query.get('after')) || 0}`));
        return { ...status, previewPort: undefined, preview: await previewUrl(id, context.url.hostname, status.previewPort as number | null) };
      }
      case 'job':
        return answer(await callRunner(id, `job?id=${encodeURIComponent(query.get('id') ?? '')}`));
      default:
        return fail(404, 'Unknown request.');
    }
  });

export const POST: APIRoute = (context) =>
  withToken(context, async (token, _query, user) => {
    const body = (await context.request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      throw new BadRequest('Invalid request.');
    }
    const { owner, repo } = repoFrom((n) => body[n]);
    const branch = branchFrom(body.branch);
    if (!hasRunner()) {
      return fail(404, 'Running sites is not set up.');
    }
    const id = await workspaceId(user, owner, repo, branch);
    const place = `${user} ${owner}/${repo}`.toLowerCase();
    const send = async (path: string, value: unknown = {}) => answer(await callRunner(id, path, { method: 'POST', body: JSON.stringify(value) }));

    switch (context.params.action) {
      case 'open': {
        const root = join(text(body.root));
        if (root === null) {
          throw new BadRequest('Unknown folder.');
        }
        const env = body.variables ? await unseal(text(body.variables, 200_000), place) : {};
        if (!env) {
          throw new BadRequest('The saved variables can no longer be read. Enter them again under Settings.');
        }
        const live = Array.isArray(body.mounts) ? body.mounts.filter((m): m is string => typeof m === 'string') : [];
        const { version, sources, skipped } = await siteSources(token, owner, repo, branch, live);
        await send('open', { version, sources, root, env, start: text(body.start), prepare: text(body.prepare, 5000) });
        return { skipped };
      }
      case 'variables': {
        const given = Object.entries((body.values as Record<string, unknown>) ?? {});
        if (given.length > 100 || !given.every(([k, v]) => VARIABLE.test(k) && typeof v === 'string' && v.length <= 20_000)) {
          throw new BadRequest('Use names with letters, numbers and underscores, such as API_KEY.');
        }
        return { sealed: await seal(Object.fromEntries(given) as Record<string, string>, place) };
      }
      case 'files':
        return send('files', { files: Array.isArray(body.files) ? body.files : [] });
      case 'script':
        return send('script', { command: text(body.command), script: text(body.script), targets: Array.isArray(body.targets) ? body.targets : [], answers: Array.isArray(body.answers) ? body.answers.map((a) => text(a, 20_000)) : [] });
      case 'undo':
        return send('undo', { id: text(body.id, 20), paths: body.paths });
      case 'restart':
      case 'stop':
        return send(context.params.action);
      default:
        return fail(404, 'Unknown request.');
    }
  });
