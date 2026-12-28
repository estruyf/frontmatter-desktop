// A site's files in a folder on this computer: which ones there are, what they hold, and
// writing them. Paths are relative to the folder and use `/`, as everywhere else in the app.

import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';

export interface Entry {
  path: string;
  size: number;
  mtime: number;
}

/** Folders that are never part of a site, for a folder without Git to say so. */
const SKIP = new Set(['.git', 'node_modules', '.astro', '.next', '.nuxt', '.svelte-kit', '.cache', '.wrangler', '.vercel', '.netlify', '.turbo', '.workspaces']);
const MAX_FILES = 200_000;

/** On a Mac without Apple's developer tools, `/usr/bin/git` is there, but all it does is open an
 *  installer: for every look at a folder again. So there it counts as not installed. */
const developerTools = () => {
  try {
    return existsSync(execFileSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim());
  } catch {
    return false;
  }
};
let tools = { there: false, at: -Infinity };

/** The name or path of Git; null when it is not on this computer. */
export function gitProgram(env: NodeJS.ProcessEnv = process.env, platform = process.platform, hasTools = () => {
  // Once they are there they stay; until then someone can be installing them.
  if (!tools.there && Date.now() - tools.at > 3000) {
    tools = { there: developerTools(), at: Date.now() };
  }
  return tools.there;
}): string | null {
  if (env.FM_GIT) {
    return env.FM_GIT;
  }
  const first = platform === 'darwin' ? (env.PATH ?? '').split(':').find((dir) => dir && existsSync(`${dir}/git`)) : undefined;
  return first === '/usr/bin' && !hasTools() ? null : 'git';
}

/** For starting it. One that is not there fails as a missing program does. */
export const gitBinary = () => gitProgram() ?? 'git-is-not-installed';

/** Run Git in a folder. Resolves with what it printed, or null when it failed. */
export function git(cwd: string, args: string[], { limit = 200_000_000, env }: { limit?: number; env?: NodeJS.ProcessEnv } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    // Nothing the folder's own settings name may run just because it is looked at.
    execFile(gitBinary(), ['-c', 'core.fsmonitor=false', ...args], { cwd, maxBuffer: limit, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env }, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout));
  });
}

/** The folders that are their own Git repository: the site, and its submodules that are there. */
export async function repositories(root: string): Promise<string[]> {
  if (!existsSync(join(root, '.git'))) {
    return [];
  }
  const modules = await readFile(join(root, '.gitmodules'), 'utf8').catch(() => '');
  const paths = [...modules.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => m[1].replace(/\/+$/, ''));
  return ['', ...paths.filter((p) => p && !p.split('/').includes('..') && existsSync(join(root, p, '.git')))];
}

/** Every file of the site. With Git, the files it tracks or would track, so that build output
 *  and packages stay out; without, everything but the usual folders for those. */
export async function listFiles(root: string): Promise<Entry[]> {
  const repos = await repositories(root);
  let paths: string[] | null = null;
  if (repos.length > 0) {
    const lists = await Promise.all(
      repos.map(async (repo) => {
        const out = await git(join(root, repo), ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
        return out === null ? null : out.split('\0').filter(Boolean).map((p) => (repo ? `${repo}/${p}` : p));
      }),
    );
    paths = lists[0] === null ? null : [...new Set(lists.flatMap((l) => l ?? []))];
  }
  paths ??= await walk(root);
  const entries: Entry[] = [];
  const wanted = paths.slice(0, MAX_FILES);
  // In groups, so that a large site doesn't open thousands of files at once.
  for (let i = 0; i < wanted.length; i += 256) {
    const found = await Promise.all(
      wanted.slice(i, i + 256).map(async (path) => {
        const info = await lstat(join(root, path)).catch(() => null);
        // A link is not a file of its own: saving over one would replace the link.
        return info?.isFile() ? { path, size: info.size, mtime: Math.round(info.mtimeMs) } : null;
      }),
    );
    entries.push(...found.filter((e): e is Entry => e !== null));
  }
  return entries;
}

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  const visit = async (dir: string, prefix: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (out.length >= MAX_FILES) {
        return;
      }
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) {
          await visit(join(dir, entry.name), `${prefix}${entry.name}/`);
        }
      } else if (entry.isFile() && entry.name !== '.DS_Store') {
        out.push(`${prefix}${entry.name}`);
      }
    }
  };
  await visit(root, '');
  return out;
}

/** The version of a text file, as Git names it: the same content has the same name. */
export const blobSha = (bytes: Buffer) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** A version for a file that is too heavy to read just to name it: an image changes its
 *  size or its time when it changes. */
export const statSha = (entry: Entry) => createHash('sha1').update(`${entry.path}\0${entry.size}\0${entry.mtime}`).digest('hex');

/** The place of a site's file on disk. Refuses a path that leaves the folder, also through a link. */
export async function locate(root: string, path: string): Promise<string> {
  const target = join(root, ...path.split('/'));
  const base = await realpath(root);
  let existing = target;
  while (!existsSync(existing)) {
    existing = dirname(existing);
  }
  const real = await realpath(existing);
  if (real !== base && !real.startsWith(base + sep)) {
    throw new Error(`"${path}" is outside the site.`);
  }
  return target;
}

export async function readBytes(root: string, path: string): Promise<Buffer | null> {
  const file = await locate(root, path).catch(() => null);
  const info = file ? await lstat(file).catch(() => null) : null;
  return file && info?.isFile() ? readFile(file) : null;
}

/** `ignoreBOM` keeps a byte order mark in the text, so saving doesn't drop it. */
export const decode = (bytes: Buffer) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

/** Write a file in one step, so that a crash halfway leaves the old version. */
export async function writeBytes(root: string, path: string, bytes: Buffer): Promise<void> {
  const file = await locate(root, path);
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, bytes);
    // A script stays one that can be run.
    const mode = (await stat(file).catch(() => null))?.mode;
    if (mode !== undefined) {
      await chmod(temporary, mode & 0o777);
    }
    await rename(temporary, file);
  } catch (e) {
    await rm(temporary, { force: true });
    throw e;
  }
}

export async function removeFile(root: string, path: string): Promise<void> {
  await rm(await locate(root, path), { force: true });
}
