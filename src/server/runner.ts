// The way to the runner: a container per person and site in production, a process on this
// computer in development. See runner/server.mjs for what it does.

import { env } from 'cloudflare:workers';
import { archiveLink, branchHead, GitHubError, parseModules, readPage, readTree } from './github';
import { secretName } from './session';

export const hasRunner = () => !!(env.RUNNER || env.RUNNER_URL);

/** One workspace per person, site and branch. Built from the session, never from the request. */
export const workspaceId = (user: string, owner: string, repo: string, branch: string) =>
  secretName(`workspace ${user} ${owner}/${repo} ${branch}`.toLowerCase(), 24);

export async function callRunner(id: string, path: string, init: { method?: string; body?: string } = {}): Promise<Response> {
  const request = { method: init.method ?? 'GET', body: init.body, headers: { 'Content-Type': 'application/json', 'X-Runner-Key': env.RUNNER_KEY ?? '' } };
  try {
    if (env.RUNNER) {
      return (await env.RUNNER.getByName(id).fetch(`http://runner/w/${id}/${path}`, request)) as unknown as Response;
    }
    return await fetch(`${env.RUNNER_URL}/w/${id}/${path}`, request);
  } catch (e) {
    console.error('Runner:', e);
    throw new GitHubError('The machine for this site could not be reached. Try again in a moment.', 502);
  }
}

/** Where the browser finds the running site. */
export async function previewUrl(id: string, appHost: string, port: number | null): Promise<string | null> {
  if (env.RUNNER) {
    return env.PREVIEW_HOST ? `https://${id}-${await secretName(`preview ${id}`, 24)}.${env.PREVIEW_HOST}` : null;
  }
  // The other name for this computer, so the site and the app don't share cookies.
  return port ? `http://${appHost === 'localhost' ? '127.0.0.1' : 'localhost'}:${port}` : null;
}

export interface Source {
  path: string;
  name: string;
  url: string;
}

/** Download links for the site and its submodules, and a version that changes with them. */
export async function siteSources(token: string, owner: string, repo: string, branch: string, live: string[]): Promise<{ version: string; sources: Source[]; skipped: string[] }> {
  const tree = await readTree(token, owner, repo, branch);
  const wanted = [{ path: '', owner, repo, sha: tree.head }];
  const skipped: string[] = [];
  if (tree.submodules.length > 0) {
    const text = (await readPage(token, owner, repo, branch, '.gitmodules'))?.text ?? '';
    const modules = parseModules(text, owner);
    for (const { path, sha } of tree.submodules) {
      const m = modules.find((x) => x.path === path);
      if (!m) {
        skipped.push(path);
        continue;
      }
      // Content is shown from its branch, so the site has to run with the same version.
      wanted.push({ path, owner: m.owner, repo: m.repo, sha: live.includes(path) && m.branch ? await branchHead(token, m.owner, m.repo, m.branch) : sha });
    }
  }
  const sources: Source[] = [];
  for (const w of wanted) {
    try {
      sources.push({ path: w.path, name: `${w.owner}/${w.repo}`, url: await archiveLink(token, w.owner, w.repo, w.sha) });
    } catch (e) {
      if (!w.path || !(e instanceof GitHubError) || e.status !== 404) {
        throw e;
      }
      skipped.push(w.path);
    }
  }
  return { version: wanted.map((w) => w.sha).join(' '), sources, skipped };
}
