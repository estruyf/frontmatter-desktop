// Running the site with the changes of a review, in a copy of its own. The person's folder and
// what they run from it stay as they are. The copy borrows the versions Git has already, and it
// is gone when it stops.

import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { servePreview, Workspace } from '../../runner/server.mjs';
import type { Together } from '../core/review';
import { repositories } from './files';
import { GitError, remoteOf, run } from './git';
import { placesFor, type Tools, usedBy } from './review';
import { headToRun } from './reviews';

/** Nobody looked at it for this long, so nobody needs it. */
const IDLE = 30 * 60_000;
/** The packages are the same when these are. */
const PACKAGES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', '.yarnrc.yml', 'bun.lock', 'bun.lockb', '.npmrc'];

export interface RunSpec {
  root: string;
  env: Record<string, string>;
  start: string;
  prepare: string;
}
interface Copy {
  number: number;
  part: string;
  head: string;
  dir: string;
  ws: Workspace;
  looked: number;
  gone: boolean;
}

const git = async (cwd: string, ...args: string[]) => {
  const ran = await run(cwd, args, 5 * 60_000);
  if (!ran.ok) {
    throw new GitError(`A copy of the site could not be made: ${ran.err.trim().split('\n').pop()?.slice(0, 300) || 'Git gave no reason'}`);
  }
  return ran.out.trim();
};
const there = (path: string) => stat(path).then(() => true, () => false);

/** The files of one version in an empty folder, as a repository without the hooks of the other. */
export async function checkoutInto(dir: string, from: string, head: string): Promise<void> {
  const own = await git(from, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  await git(dir, 'init', '-q', '--template=', ...(head.length === 64 ? ['--object-format=sha256'] : []));
  await mkdir(join(dir, '.git', 'objects', 'info'), { recursive: true });
  await writeFile(join(dir, '.git', 'objects', 'info', 'alternates'), `${join(own, 'objects')}\n`);
  // Of a repository that was not read in full, Git has to know where it ends.
  await copyFile(join(own, 'shallow'), join(dir, '.git', 'shallow')).catch(() => {});
  // Files that Git keeps elsewhere, as with LFS, come from the same place.
  const address = (await run(from, ['config', '--get', `remote.${await remoteOf(from)}.url`])).out.trim();
  if (address) {
    await git(dir, 'remote', 'add', 'origin', address);
  }
  await git(dir, 'checkout', '-q', '--detach', head);
}

/** Copy on write where the computer can, so that it takes no room and next to no time. */
const cloneFolder = (from: string, to: string) =>
  new Promise<boolean>((resolve) => {
    execFile('/bin/cp', process.platform === 'darwin' ? ['-Rc', from, to] : ['-R', '--reflink=auto', from, to], { timeout: 10 * 60_000 }, (error) => resolve(!error));
  });

/** What is not in Git and the site needs all the same: its packages, and its own variables. */
export async function furnish(dir: string, from: string, root: string): Promise<void> {
  for (const part of new Set(['', root])) {
    const [mine, copy] = [join(from, part), join(dir, part)];
    if (!(await there(copy))) {
      continue;
    }
    for (const name of (await readdir(mine).catch(() => [])).filter((n) => /^\.env(\..+)?$/.test(n))) {
      if (!(await there(join(copy, name)))) {
        await copyFile(join(mine, name), join(copy, name)).catch(() => {});
      }
    }
    const read = (base: string) => Promise.all(PACKAGES.map((n) => readFile(join(base, n), 'utf8').catch(() => null)));
    const same = JSON.stringify(await read(mine)) === JSON.stringify(await read(copy));
    // Also when it is a link to another folder: the copy gets one of its own.
    const packages = await realpath(join(mine, 'node_modules')).catch(() => '');
    if (same && packages && !(await there(join(copy, 'node_modules')))) {
      if (await cloneFolder(packages, join(copy, 'node_modules'))) {
        // What tools remembered is about the other folder.
        await Promise.all(['.vite', '.cache', '.astro'].map((n) => rm(join(copy, 'node_modules', n), { recursive: true, force: true })));
      } else {
        await rm(join(copy, 'node_modules'), { recursive: true, force: true });
      }
    }
  }
}

/** A link in the site can have the full path of the person's own folder in it, such as one from
 *  `src/content` to a content folder. In the copy it goes to the same place in the copy: the site
 *  would show what the person has, and not the review. */
async function keepLinksInside(dir: string, root: string, paths: string[]): Promise<void> {
  const homes = new Set([root, await realpath(root)]);
  for (const path of paths) {
    const files = (await git(join(dir, path), 'ls-files', '-s', '-z')).split('\0');
    for (const [, name] of files.flatMap((f) => [/^120000 [^\t]*\t([^]+)$/.exec(f)].filter((m) => !!m))) {
      const link = join(dir, path, name);
      const to = await readlink(link).catch(() => '');
      const inside = isAbsolute(to) ? [...homes].map((h) => relative(h, to)).find((r) => r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r)) : undefined;
      if (inside !== undefined) {
        await rm(link);
        await symlink(join(dir, inside), link);
      }
    }
  }
}

/** One version of the site with its content folders. `given`: the version of each repository that
 *  is in the review; the site itself is there in any case, and says which one the others are at. */
export async function checkoutAll(dir: string, root: string, given: Map<string, string>): Promise<void> {
  const head = given.get('')!;
  await checkoutInto(dir, root, head);
  const paths = [''];
  for (const path of (await repositories(root)).filter(Boolean)) {
    const [from, version] = [join(root, path), given.get(path) ?? (await usedBy(root, head, path))];
    if (!version) {
      continue;
    }
    if (!(await run(from, ['cat-file', '-e', `${version}^{commit}`])).ok) {
      await git(from, 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--refmap=', await remoteOf(from), version);
    }
    await mkdir(join(dir, path), { recursive: true });
    await checkoutInto(join(dir, path), from, version);
    paths.push(path);
  }
  await keepLinksInside(dir, root, paths);
}

export class ReviewSites {
  private readonly copies = new Map<string, Copy>();
  private readonly timer = setInterval(() => {
    for (const [id, copy] of this.copies) {
      if (Date.now() - copy.looked > IDLE) {
        void this.stop(id);
      }
    }
  }, 60_000).unref();

  /** One for each site. It returns before the site runs: `status` tells how far it is. */
  async open(id: string, from: string, { part, number, head, together }: { part: string; number: number; head: string; together: Array<Pick<Together, 'part' | 'number' | 'head'>> }, spec: RunSpec, tools: Tools): Promise<void> {
    const versions = new Map<string, string>();
    for (const one of [...together, { part, number, head }]) {
      await headToRun(from, one.number, one.head, tools, one.part);
      versions.set(one.part, one.head);
    }
    if (!versions.has('')) {
      // Only its content is in the review: the rest is as it is online.
      const site = (await placesFor(from, tools)).at(-1)!;
      versions.set('', await git(from, 'rev-parse', '--verify', `refs/remotes/${await remoteOf(from)}/${site.base}`));
    }
    await this.stop(id);
    const dir = await mkdtemp(join(await realpath(tmpdir()), 'frontmatter-review-'));
    const copy: Copy = { number, part, head, dir, ws: await servePreview(new Workspace(dir)), looked: Date.now(), gone: false };
    const other = this.copies.get(id);
    this.copies.set(id, copy);
    if (other) {
      // Two were asked for at the same moment.
      await this.discard(other);
    }
    copy.ws.phase = 'installing';
    copy.ws.log('runner', 'Making a copy of the site…');
    void (async () => {
      try {
        await checkoutAll(dir, from, versions);
        await furnish(dir, from, spec.root);
        copy.ws.phase = 'ready';
        if (!copy.gone) {
          copy.ws.open(spec);
        }
      } catch (e) {
        copy.ws.phase = 'failed';
        copy.ws.error = (e as Error).message;
      }
      if (copy.gone) {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    })();
  }

  status(id: string, after: number) {
    const copy = this.copies.get(id);
    if (!copy) {
      return null;
    }
    copy.looked = Date.now();
    return { number: copy.number, part: copy.part, head: copy.head, ...copy.ws.status(after) };
  }

  async stop(id: string): Promise<void> {
    const copy = this.copies.get(id);
    this.copies.delete(id);
    if (copy) {
      await this.discard(copy);
    }
  }

  private async discard(copy: Copy): Promise<void> {
    copy.gone = true;
    await copy.ws.close();
    // It can have been on its way to start the site at that moment.
    await copy.ws.queue(() => copy.ws.close());
    copy.ws.preview.closeAllConnections();
    copy.ws.preview.close();
    // The variables can be secret, so those go first.
    const names = await readdir(copy.dir).catch(() => []);
    await Promise.all(names.filter((n) => n.startsWith('.env')).map((n) => rm(join(copy.dir, n), { force: true }).catch(() => {})));
    // Something that was starting can still write for a moment. Its packages can be many files:
    // nobody has to wait for that, and the computer clears this folder too.
    const cleared = rm(copy.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    await Promise.race([cleared, new Promise((r) => setTimeout(r, 4000).unref())]);
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await Promise.all([...this.copies.keys()].map((id) => this.stop(id)));
  }
}
