// Ways to begin with a site that is not on this computer yet: a new one, or a copy of one
// that is on GitHub or elsewhere.

import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { folderName, starter, type StarterKind } from '../core/starter';
import { gitBinary } from './files';
import { BadRequest } from './project';

const CLONE_MS = 15 * 60_000;

/** The folder a new site goes in, which must be free. */
async function free(parent: string, name: string): Promise<string> {
  const base = parent.startsWith('~/') ? join(homedir(), parent.slice(2)) : parent;
  if (!isAbsolute(base)) {
    throw new BadRequest('Choose the folder to put the site in.');
  }
  const folder = join(resolve(base), name);
  if (await stat(folder).catch(() => null)) {
    const inside = await readdir(folder).catch(() => ['?']);
    if (inside.length > 0) {
      throw new BadRequest(`There already is a folder “${name}” there. Choose another name or another place.`);
    }
  }
  return folder;
}

const run = (args: string[], cwd: string, timeout = 20_000, signal?: AbortSignal) =>
  new Promise<{ ok: boolean; err: string; missing: boolean }>((done) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -oBatchMode=yes', LC_ALL: 'C' };
    execFile(gitBinary(), args, { cwd, timeout, signal, maxBuffer: 20_000_000, windowsHide: true, env }, (error, _out, err) => done({ ok: !error, err: String(err), missing: (error as NodeJS.ErrnoException | null)?.code === 'ENOENT' }));
  });

export async function createSite({ kind, title, parent }: { kind: StarterKind; title: string; parent: string }): Promise<string> {
  if (!title.trim()) {
    throw new BadRequest('Give your site a name.');
  }
  const folder = await free(parent, folderName(title));
  for (const [path, text] of Object.entries(starter(kind, title.trim(), basename(folder), new Date()))) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  // With a history from the start, a change can be undone. Without Git the site works too.
  if ((await run(['init', '-q', '-b', 'main'], folder)).ok) {
    await run(['add', '-A'], folder);
    await run(['commit', '-q', '-m', 'Start of the site'], folder);
  }
  return folder;
}

/** `owner/site`, as people know it from GitHub, or any address Git understands. */
export function cloneAddress(given: string): { url: string; name: string } | null {
  const text = given.trim().replace(/\/+$/, '');
  const short = /^[\w.-]+\/[\w.-]+$/.test(text) && !text.startsWith('.') ? `https://github.com/${text}` : text;
  // The address of a page on GitHub, such as a folder of the site.
  const url = short.replace(/^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+?)(\.git)?(\/.*)?$/, '$1$2');
  if (!/^(https?:\/\/|ssh:\/\/|file:\/\/|[\w.-]+@[\w.-]+:)[^\s]+$/.test(url) || url.includes('/-')) {
    return null;
  }
  const name = url.split(/[/:]/).pop()!.replace(/\.git$/, '').replace(/^[.-]+/, '');
  return /^[\w.-]+$/.test(name) ? { url, name } : null;
}

export async function cloneSite({ address, parent }: { address: string; parent: string }, signal?: AbortSignal): Promise<string> {
  const from = cloneAddress(address);
  if (!from) {
    throw new BadRequest('This is not the address of a repository. It looks like https://github.com/you/your-site.');
  }
  const folder = await free(parent, from.name);
  const existed = !!(await stat(folder).catch(() => null));
  await mkdir(dirname(folder), { recursive: true });
  const { ok, err, missing } = await run(['clone', '-q', '--recurse-submodules', '--', from.url, folder], dirname(folder), CLONE_MS, signal);
  if (ok) {
    return folder;
  }
  if (!existed) {
    // Only what this attempt left: the folder was not there before.
    await rm(folder, { recursive: true, force: true });
  }
  if (signal?.aborted) {
    throw new BadRequest('Stopped.');
  }
  if (missing) {
    throw new BadRequest('Git is not on this computer yet. Close this and choose “Check this computer” to get it.');
  }
  if (/not found|does not exist|not appear to be a git/i.test(err)) {
    throw new BadRequest('There is no such repository, or you have no access to it. Check the address.');
  }
  if (/could not read Username|Authentication|Permission denied|terminal prompts disabled|403|401/i.test(err)) {
    throw new BadRequest('This repository asks you to sign in, and Git on this computer is not signed in there. Close this and choose “Check this computer” to sign in, or get the site in another way and open its folder here.');
  }
  if (/resolve host|unable to access|timed out|Connection/i.test(err)) {
    throw new BadRequest('The repository could not be reached. Check your connection and the address.');
  }
  throw new BadRequest(`Getting the site did not work: ${err.trim().split('\n').pop() || 'it took too long'}`);
}

/** Where a new site goes when nothing else is said: next to the last one. */
export const usualPlace = (last?: string) => (last ? dirname(last) : join(homedir(), 'Documents'));
