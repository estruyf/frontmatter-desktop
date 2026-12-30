// The runner: a working copy of a site, its dev server, and its scripts.
//
// This is what VS Code and your terminal do for the extension. The same file runs as a
// local process (`npm run dev`, `npm run demo`) and inside a Cloudflare container, one per
// person and site. It uses nothing but Node, git and tar.
//
// What it never gets is a GitHub token. The app hands over short-lived download links, and
// changes made here only reach GitHub when the person saves them in the app.

import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, readlink, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const MAX_LOG = 2000;
const MAX_OUTPUT = 5_000_000;
/** What one script may hand back, as a save has a limit too. */
const MAX_CHANGED = 25_000_000;
/** What is kept in memory while a script runs in a folder without Git, to undo it. */
const MAX_KEPT = 100_000_000;
const MAX_BODY = 60_000_000;
const SCRIPT_TIMEOUT = 5 * 60_000;
/** The app's own cookies. On one computer the preview shares a host name with the app. */
const APP_COOKIE = /^(fm_session|fm_oauth_state)$/;

const inside = (root, path) => path === root || path.startsWith(root + sep);
// eslint-disable-next-line no-control-regex
const plain = (text) => text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r(?!\n)/g, '\n');

/** Why a command could not start, when its program is not on this computer; else ''. A shell says
 *  127 for that, but also when something that program starts is missing. */
export const notHere = (command, code, path = process.env.PATH ?? '') => {
  const program = command.trim().split(/\s+/)[0];
  if (code !== 127 || !/^[\w.-]+$/.test(program) || program === 'cd' || path.split(delimiter).some((dir) => dir && existsSync(join(dir, program)))) {
    return '';
  }
  return ['npm', 'npx', 'node', 'pnpm', 'yarn'].includes(program)
    ? `Your site needs Node.js to run here, and “${program}” was not found. Get Node.js from nodejs.org, then open the app again. Writing and publishing work without it.`
    : `“${program}” is not on this computer, and your site needs it to run here.`;
};

export class Workspace {
  /**
   * `inPlace`: the folder is the person's own copy of the site, on their own computer.
   * Nothing is downloaded into it or cleared from it, programs get the person's own
   * environment, and a script can run without the site being started.
   */
  constructor(dir, { onUse = () => {}, inPlace = false } = {}) {
    this.dir = dir;
    this.onUse = onUse;
    this.inPlace = inPlace;
    this.phase = inPlace ? 'ready' : 'new';
    this.error = null;
    this.server = { state: 'off', port: null, base: '/', error: null };
    this.lines = [];
    this.seq = 0;
    this.spec = null;
    this.child = null;
    this.busy = Promise.resolve();
    this.jobs = new Map();
    this.previewPort = null;
    // Programs that run now: getting the site ready, and scripts.
    this.setup = new Set();
    this.scripts = new Set();
  }

  log(source, text) {
    for (const line of plain(text).split('\n')) {
      if (line.trim()) {
        this.lines.push({ n: ++this.seq, source, text: line.slice(0, 2000) });
      }
    }
    this.lines.splice(0, Math.max(0, this.lines.length - MAX_LOG));
  }

  status(after = 0) {
    return {
      phase: this.phase,
      error: this.error,
      version: this.spec?.version ?? null,
      server: { state: this.server.state, base: this.server.base, error: this.server.error },
      command: this.startCommand ?? null,
      previewPort: this.previewPort,
      last: this.seq,
      lines: this.lines.filter((l) => l.n > after).slice(-500),
    };
  }

  /** One thing at a time: a script must not run while the files under it are replaced. */
  queue(task) {
    const next = this.busy.then(task, task);
    this.busy = next.catch(() => {});
    return next;
  }

  /** The folder with frontmatter.json, which scripts and commands run in. */
  get root() {
    return join(this.dir, this.spec?.root ?? '');
  }

  env() {
    const { PATH, HOME, USER, LANG, TMPDIR, PUPPETEER_SKIP_DOWNLOAD, PUPPETEER_EXECUTABLE_PATH } = process.env;
    // Only what a program needs to run. Everything else, such as keys in the runner's own
    // environment, stays out of reach of the site's code.
    if (this.inPlace) {
      const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|FM_)/.test(k)));
      return { ...own, NO_COLOR: '1', BROWSER: 'none', ASTRO_TELEMETRY_DISABLED: '1', NEXT_TELEMETRY_DISABLED: '1', ...this.spec?.env };
    }
    const base = { PATH, HOME, USER, LANG: LANG ?? 'C.UTF-8', TMPDIR, PUPPETEER_SKIP_DOWNLOAD, PUPPETEER_EXECUTABLE_PATH, NO_COLOR: '1', BROWSER: 'none', ASTRO_TELEMETRY_DISABLED: '1', NEXT_TELEMETRY_DISABLED: '1' };
    return { ...Object.fromEntries(Object.entries(base).filter(([, v]) => v !== undefined)), ...this.spec?.env };
  }

  /** Get the site ready and start it. Returns at once; `status` tells how far it is. */
  open(spec) {
    if (this.phase === 'downloading' || this.phase === 'installing') {
      return;
    }
    this.phase = 'downloading';
    this.error = null;
    void this.queue(async () => {
      try {
        const fresh = !this.inPlace && (this.spec?.version !== spec.version || !existsSync(join(this.dir, '.git')));
        await this.stopServer();
        this.spec = spec;
        this.halted = false;
        if (fresh) {
          await this.download(spec.sources);
        }
        this.phase = 'installing';
        await this.install();
        if (spec.prepare) {
          await this.command('setup', spec.prepare);
        }
        this.phase = 'ready';
        await this.startServer();
      } catch (e) {
        if (this.halted) {
          // Stopped by the person, which is not a problem to report.
          this.phase = this.inPlace ? 'ready' : 'new';
          return this.log('runner', 'Stopped.');
        }
        this.phase = 'failed';
        this.error = e.message;
        this.log('runner', e.message);
      }
    });
  }

  async download(sources) {
    await mkdir(this.dir, { recursive: true });
    if (existsSync(join(this.dir, '.git'))) {
      // Keep what git ignores, above all node_modules, so an update is quick.
      const known = await this.git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
      await Promise.all(known.split('\0').filter(Boolean).map((f) => rm(join(this.dir, f), { force: true })));
      await rm(join(this.dir, '.git'), { recursive: true, force: true });
    }
    for (const { path, url, name } of sources) {
      this.log('runner', `Downloading ${name}…`);
      const target = join(this.dir, path);
      if (!inside(this.dir, target)) {
        throw new Error(`"${path}" is outside the site.`);
      }
      await mkdir(target, { recursive: true });
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`${name} could not be downloaded (${res.status}).`);
      }
      const tar = spawn('tar', ['-xzf', '-', '--strip-components=1', '-C', target], { stdio: ['pipe', 'ignore', 'pipe'] });
      let problem = '';
      tar.stderr.on('data', (d) => (problem += d));
      const done = new Promise((ok, no) => (tar.once('error', no), tar.once('close', (code) => (code === 0 ? ok() : no(new Error(`${name} could not be unpacked: ${problem.slice(0, 300)}`))))));
      await Promise.all([pipeline(Readable.fromWeb(res.body), tar.stdin), done]);
    }
    await this.fixLinks();
    // A baseline to compare with after a script. It never leaves this folder.
    await this.git(['init', '-q']);
    await this.git(['add', '-A']);
    await this.git(['commit', '-q', '--allow-empty', '-m', 'Start']);
  }

  /** Absolute links point at the computer the site was made on. Here they lead nowhere, or
   *  worse, to the person's real files. Point them at the same file in this copy instead. */
  async fixLinks() {
    const visit = async (dir) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules' && entry.name !== '.git') {
            await visit(path);
          }
        } else if (entry.isSymbolicLink()) {
          await this.fixLink(path);
        }
      }
    };
    await visit(this.dir);
  }

  async fixLink(path) {
    const target = await readlink(path);
    if (!isAbsolute(target) && inside(this.dir, resolve(dirname(path), target))) {
      return;
    }
    const parts = target.split('/').filter((p) => p && p !== '.' && p !== '..');
    await unlink(path);
    for (let i = isAbsolute(target) ? 1 : 0; i < parts.length; i++) {
      const candidate = join(this.dir, ...parts.slice(i));
      if (candidate !== path && existsSync(candidate)) {
        await symlink(relative(dirname(path), candidate), path);
        this.log('runner', `Linked ${relative(this.dir, path)} to ${relative(this.dir, candidate)}`);
        return;
      }
    }
    this.log('runner', `Removed the link ${relative(this.dir, path)}: it points outside the site.`);
  }

  git(args) {
    const settings = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.compression=0', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'user.name=runner', '-c', 'user.email=runner@localhost', '-c', 'gc.auto=0', '-c', 'core.fsmonitor=false'];
    const env = { ...this.env(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: dirname(this.dir) };
    return run('git', [...settings, ...args], { cwd: this.dir, env, limit: 50_000_000 }).then((r) => {
      if (r.code !== 0) {
        throw new Error(`git ${args[0]} failed: ${r.stderr.slice(0, 300)}`);
      }
      return r.stdout;
    });
  }

  async packageJson() {
    try {
      return JSON.parse(await readFile(join(this.root, 'package.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  manager() {
    const has = (f) => existsSync(join(this.root, f)) || existsSync(join(this.dir, f));
    if (has('pnpm-lock.yaml')) {
      return { name: 'pnpm', install: 'pnpm install --frozen-lockfile' };
    }
    if (has('yarn.lock')) {
      return { name: 'yarn', install: 'yarn install' };
    }
    if (has('bun.lock') || has('bun.lockb')) {
      return { name: 'bun', install: 'bun install' };
    }
    return { name: 'npm', install: has('package-lock.json') ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund' };
  }

  async install() {
    const pkg = await this.packageJson();
    const manager = this.manager();
    const needed = pkg && Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
    const command = this.spec.install || (needed ? manager.install : '');
    if (!command) {
      return;
    }
    if (this.inPlace) {
      // Their own packages: only installed when there are none yet.
      if (!existsSync(join(this.root, 'node_modules'))) {
        await this.command('install', command);
      }
      return;
    }
    const hash = createHash('sha256').update(command);
    for (const f of ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']) {
      hash.update(await readFile(join(this.root, f)).catch(() => ''));
    }
    const wanted = hash.digest('hex');
    const mark = join(this.root, 'node_modules', '.runner');
    if ((await readFile(mark, 'utf8').catch(() => '')) === wanted) {
      this.log('runner', 'Packages are up to date.');
      return;
    }
    await this.command('install', command);
    if (existsSync(join(this.root, 'node_modules'))) {
      await writeFile(mark, wanted);
    }
  }

  async command(source, command) {
    this.log(source, `$ ${command}`);
    const { code } = await run('sh', ['-c', command], { cwd: this.root, env: this.env(), timeout: 15 * 60_000, running: this.setup, onText: (t) => this.log(source, t) });
    if (code !== 0) {
      throw new Error((this.inPlace && notHere(command, code)) || `"${command}" failed. See the log for the reason.`);
    }
  }

  async defaultStart() {
    const pkg = await this.packageJson();
    const script = ['dev', 'start', 'serve'].find((s) => pkg?.scripts?.[s]);
    if (script) {
      return `${this.manager().name} run ${script}`;
    }
    const has = (...files) => files.some((f) => existsSync(join(this.root, f)));
    if (has('hugo.toml', 'hugo.yaml', 'hugo.json', 'config/_default') || (has('config.toml', 'config.yaml') && has('content'))) {
      return 'hugo server -D';
    }
    return has('_config.yml') && has('Gemfile') ? 'bundle exec jekyll serve' : '';
  }

  async startServer() {
    await this.stopServer();
    const command = this.spec.start || (await this.defaultStart());
    this.startCommand = command;
    if (!command) {
      this.server = { state: 'off', port: null, base: '/', error: 'No start command was found. Set one under Settings.' };
      return;
    }
    this.log('site', `$ ${command}`);
    const child = spawn('sh', ['-c', command], { cwd: this.root, env: this.env(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    const server = (this.server = { state: 'starting', port: null, base: '/', error: null });
    let seen = '';
    const read = (d) => {
      const text = String(d);
      this.log('site', text);
      if (server.port === null) {
        // Every common dev server prints its address when it is ready.
        seen = (seen + plain(text)).slice(-4000);
        const m = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)(?=[\s/])([^\s"'()]*)/.exec(seen);
        if (m) {
          server.port = Number(m[1]);
          server.base = m[2].startsWith('/') ? m[2] : '/';
          void waitForPort(server.port, () => this.child === child).then((ok) => {
            if (ok && server.state === 'starting') {
              server.state = 'running';
            }
          });
        }
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('error', (e) => Object.assign(server, { state: 'failed', error: e.message }));
    child.once('exit', (code) => {
      if (this.child === child) {
        this.child = null;
        Object.assign(server, { state: 'failed', port: null, error: (this.inPlace && notHere(command, code)) || `The site stopped (exit code ${code ?? 'none'}). See the log for the reason.` });
      }
    });
  }

  async stopServer() {
    const child = this.child;
    this.child = null;
    this.server = { state: 'off', port: null, base: '/', error: null };
    this.halted = this.setup.size > 0;
    await Promise.all([child, ...this.setup].filter(Boolean).map(killGroup));
  }

  /** Before the app or the runner itself stops: nothing it started may stay behind. */
  async close() {
    for (const job of this.jobs.values()) {
      job.stop = true;
    }
    await Promise.all([this.stopServer(), ...[...this.scripts].map(killGroup)]);
  }

  /** Put the editor's version of files in the working copy; `null` removes one. */
  async write(files) {
    if (this.inPlace) {
      // Unsaved edits stay in the app: this folder only gets what the person saves.
      return;
    }
    for (const f of files) {
      const path = join(this.dir, String(f.path));
      const name = relative(this.dir, path);
      if (!inside(this.dir, path) || path === this.dir || name.split(sep).some((s) => s.toLowerCase() === '.git')) {
        throw new Error(`"${f.path}" is outside the site.`);
      }
      if (f.content === null) {
        await rm(path, { force: true });
        continue;
      }
      await mkdir(dirname(path), { recursive: true });
      // Links inside the site are fine; one that leads out of it is not.
      const real = existsSync(path) ? await realpath(path) : join(await realpath(dirname(path)), basename(path));
      if (!inside(this.dir, real)) {
        throw new Error(`"${f.path}" is outside the site.`);
      }
      const bytes = typeof f.base64 === 'string' ? Buffer.from(f.base64, 'base64') : Buffer.from(String(f.content), 'utf8');
      const before = await readFile(real).catch(() => null);
      if (!before?.equals(bytes)) {
        await writeFile(real, bytes);
      }
    }
  }

  /** Files that differ from the start, with a hash of what they hold now. */
  async dirty() {
    if (this.inPlace) {
      return this.dirtyInPlace();
    }
    const out = await this.git(['status', '--porcelain', '-z', '-uall', '--no-renames']);
    const map = new Map();
    for (const entry of out.split('\0').filter(Boolean)) {
      const path = entry.slice(3);
      const info = await lstat(join(this.dir, path)).catch(() => null);
      map.set(path, info?.isFile() ? createHash('sha1').update(await readFile(join(this.dir, path))).digest('hex') : null);
    }
    return map;
  }

  /** The site's own repository and its submodules, as folders inside the site. */
  async repos() {
    if (!existsSync(join(this.dir, '.git'))) {
      return [];
    }
    const modules = await readFile(join(this.dir, '.gitmodules'), 'utf8').catch(() => '');
    const paths = [...modules.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => m[1].replace(/\/+$/, ''));
    return ['', ...paths.filter((p) => p && !p.split('/').includes('..') && existsSync(join(this.dir, p, '.git')))];
  }

  /** As `dirty`, in the person's own folder: asked of their own Git, submodules included.
   *  Without Git, every file with its size and time, which is enough to see what changed. */
  async dirtyInPlace() {
    const map = new Map();
    const repos = await this.repos();
    for (const repo of repos) {
      const { code, stdout } = await run('git', ['-c', 'core.fsmonitor=false', 'status', '--porcelain', '-z', '-uall', '--no-renames'], { cwd: join(this.dir, repo), env: this.env(), limit: 50_000_000 });
      if (code !== 0) {
        continue;
      }
      for (const entry of stdout.split('\0').filter(Boolean)) {
        const path = repo ? `${repo}/${entry.slice(3)}` : entry.slice(3);
        const info = await lstat(join(this.dir, path)).catch(() => null);
        if (info?.isFile()) {
          map.set(path, createHash('sha1').update(await readFile(join(this.dir, path))).digest('hex'));
        } else if (!info) {
          map.set(path, null);
        }
      }
    }
    if (repos.length === 0) {
      const visit = async (dir, prefix) => {
        for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          if (entry.isDirectory()) {
            if (entry.name !== 'node_modules' && entry.name !== '.git') {
              await visit(join(dir, entry.name), `${prefix}${entry.name}/`);
            }
          } else if (entry.isFile()) {
            const info = await stat(join(dir, entry.name)).catch(() => null);
            map.set(`${prefix}${entry.name}`, info ? `${info.size}:${info.mtimeMs}` : null);
          }
        }
      };
      await visit(this.dir, '');
    }
    return map;
  }

  /** The program a script names. On the person's own computer that is theirs: a path as it
   *  is written, with `~` for their home folder, and else the one their shell would find. */
  program(command) {
    const given = String(command || 'node').trim();
    if (!this.inPlace) {
      const name = basename(given);
      return { name, program: name === 'node' ? process.execPath : name, env: {} };
    }
    const path = given.startsWith('~/') ? join(process.env.HOME ?? '', given.slice(2)) : given;
    if (isAbsolute(path) && existsSync(path)) {
      return { name: basename(path), program: path, env: {} };
    }
    // A path that is not on this computer, such as Node in someone else's home folder.
    const name = basename(path);
    const found = (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, name)).find((p) => existsSync(p));
    if (found) {
      return { name, program: found, env: {} };
    }
    // Without Node of their own, the one this app runs on.
    return name === 'node' ? { name, program: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } } : { name, program: name, env: {} };
  }

  /** Start a script and return its id. The arguments are the ones the extension passes. */
  script({ command, script, targets = [], answers = [] }) {
    const id = String(this.jobs.size + 1);
    const job = { id, done: false };
    this.jobs.set(id, job);
    void this.queue(async () => {
      if (this.phase !== 'ready' && !this.inPlace) {
        throw new Error('Start the site first.');
      }
      const file = resolve(this.root, String(script).replace(/^\[\[workspace\]\]\/?/, ''));
      if (!inside(this.dir, file) || !existsSync(file)) {
        throw new Error(`Script not found: ${script}`);
      }
      const argsFor = (target) => [
        this.root,
        ...(target?.path !== undefined ? [join(this.dir, target.path)] : []),
        // The extension escapes quotes like this, and its script library undoes it.
        // A placeholder of the site gets the title of the page instead of its fields.
        ...(target?.text !== undefined ? [String(target.text)] : []),
        ...(target?.data ? [JSON.stringify(target.data).replace(/'/g, '%27')] : []),
      ];
      // Settings often hold the path of Node on someone's computer.
      const { name, program, env: extra } = this.program(command);
      const before = await this.dirty();
      const kept = new Map();
      const withGit = !this.inPlace || existsSync(join(this.dir, '.git'));
      for (const path of withGit ? before.keys() : this.worthKeeping(before, targets)) {
        kept.set(path, await readFile(join(this.dir, path)).catch(() => null));
      }
      this.log('script', `$ ${name} ${relative(this.root, file)}`);
      const result = { code: 0, timedOut: false, stdout: '', stderr: '' };
      const outputs = [];
      // A bulk script runs once for every page, as in the extension.
      for (const target of targets.length > 0 ? targets : [undefined]) {
        const one = await run(program, [file, ...argsFor(target), ...answers.map(String)], { cwd: this.root, env: { ...this.env(), ...extra }, timeout: SCRIPT_TIMEOUT, running: this.scripts, onStart: (child) => (job.end = () => killGroup(child)) });
        result.code ||= one.code ?? 1;
        result.timedOut ||= one.timedOut;
        result.stdout += one.stdout;
        result.stderr += one.stderr;
        job.finished = outputs.length + 1;
        outputs.push({ path: target?.path ?? '', code: one.code ?? 1, stdout: one.stdout.replace(/\n$/, '') });
        // One that wants to know something first asks once, not for every page.
        if (job.stop || one.timedOut || /^\s*\{\s*"questions"/.test(one.stdout)) {
          break;
        }
      }
      this.log('script', result.stderr);
      const after = await this.dirty();
      const changed = [];
      const skipped = [];
      let size = 0;
      for (const path of new Set([...before.keys(), ...after.keys()])) {
        if (before.has(path) && after.has(path) && before.get(path) === after.get(path)) {
          continue;
        }
        const info = await stat(join(this.dir, path)).catch(() => null);
        if (!info) {
          changed.push({ path, base64: null });
        } else if (info.isFile() && (size += info.size) <= MAX_CHANGED) {
          changed.push({ path, base64: (await readFile(join(this.dir, path))).toString('base64') });
        } else if (info.isFile()) {
          skipped.push(path);
        }
      }
      Object.assign(job, { done: true, code: result.code, timedOut: result.timedOut, stdout: result.stdout.replace(/\n$/, ''), stderr: result.stderr.slice(-4000), folder: this.dir, changed, skipped, outputs });
      const touched = new Set([...changed.map((c) => c.path), ...skipped]);
      for (const path of kept.keys()) {
        if (!touched.has(path)) {
          kept.delete(path);
        }
      }
      // Without Git there is no other copy of a file that was not kept.
      const lost = new Set(withGit ? [] : [...touched].filter((p) => before.has(p) && !kept.get(p)));
      Object.defineProperties(job, { kept: { value: kept }, lost: { value: lost } });
    }).catch((e) => Object.assign(job, { done: true, error: e.message }));
    // Results can be large; the last few are enough.
    for (const old of [...this.jobs.keys()].slice(0, -5)) {
      this.jobs.set(old, { id: old, done: true, error: 'This result is no longer available.' });
    }
    return { id };
  }

  /** Without Git, a script can only be undone with a copy of what was there. The files it is
   *  for come first, then the small ones, which is where the text is, up to a limit. */
  worthKeeping(before, targets) {
    const asked = new Set(targets.map((t) => t?.path));
    const size = (path) => Number(String(before.get(path)).split(':')[0]) || 0;
    const paths = [...before.keys()].sort((a, b) => Number(asked.has(b)) - Number(asked.has(a)) || size(a) - size(b));
    let left = MAX_KEPT;
    return paths.filter((path) => (left -= size(path)) >= 0);
  }

  /** Don't go on to the next page or file. The one that runs now is finished, unless `now`. */
  stopScript(id, now = false) {
    const job = this.jobs.get(String(id));
    if (job && !job.done) {
      job.stop = true;
      if (now) {
        void job.end?.();
      }
    }
  }

  /** Put back the files a script changed. */
  async undo(id, paths) {
    const job = this.jobs.get(String(id));
    const all = [...(job?.changed ?? []).map((c) => c.path), ...(job?.skipped ?? [])];
    const wanted = all.filter((p) => !Array.isArray(paths) || paths.includes(p));
    if (Array.isArray(paths) && paths.length > 0 && wanted.length === 0) {
      throw new Error('This can no longer be undone.');
    }
    const lost = wanted.filter((p) => job.lost.has(p));
    for (const path of wanted.filter((p) => !job.lost.has(p))) {
      const bytes = job.kept.get(path);
      if (bytes) {
        await mkdir(dirname(join(this.dir, path)), { recursive: true });
        await writeFile(join(this.dir, path), bytes);
      } else if (this.inPlace) {
        // Their own repository, or the submodule the file is in.
        const repo = (await this.repos()).filter((r) => r === '' || path.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
        const inner = repo ? path.slice(repo.length + 1) : path;
        const cwd = join(this.dir, repo ?? '');
        const tracked = repo !== undefined && !job.kept.has(path) && (await run('git', ['ls-files', '-z', '--', inner], { cwd, env: this.env() })).stdout;
        if (tracked) {
          await run('git', ['checkout', '-q', 'HEAD', '--', inner], { cwd, env: this.env() });
        } else {
          await rm(join(this.dir, path), { force: true });
        }
      } else if (!job.kept.has(path) && (await this.git(['ls-files', '-z', '--', path]))) {
        await this.git(['checkout', '-q', 'HEAD', '--', path]);
      } else {
        await rm(join(this.dir, path), { force: true });
      }
    }
    if (lost.length > 0) {
      throw new Error(`There is no earlier copy of ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}, as this folder has no Git. ${wanted.length > lost.length ? 'The other files are back as they were.' : ''}`.trim());
    }
  }

  /** Forward a request to the dev server. */
  proxy(req, res) {
    this.onUse();
    if (req.url === EDIT_SCRIPT) {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(`(${editInPreview})();`);
    }
    // Only a page that is shown in a frame, and not one that is opened by itself.
    const framed = req.method === 'GET' && req.headers['sec-fetch-dest'] === 'iframe';
    if (this.server.state !== 'running') {
      res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'retry-after': '2' });
      return res.end('<!doctype html><title>Not running</title><meta http-equiv="refresh" content="2"><p style="font:16px system-ui;padding:2rem">The site is not running yet.</p>');
    }
    const upstream = httpRequest({ host: 'localhost', port: this.server.port, method: req.method, path: req.url, headers: this.headers(req.headers, framed) }, (answer) => {
      const headers = { ...answer.headers };
      // The app shows the site in a frame.
      delete headers['x-frame-options'];
      if (headers['content-security-policy']) {
        headers['content-security-policy'] = String(headers['content-security-policy']).replace(/frame-ancestors[^;]*;?/gi, '');
      }
      if (headers['set-cookie']) {
        headers['set-cookie'] = headers['set-cookie'].filter((c) => !APP_COOKIE.test(c.split('=')[0].trim()));
      }
      const marked = framed && /^text\/html\b/i.test(headers['content-type'] ?? '') && !headers['content-encoding'];
      if (marked) {
        delete headers['content-length'];
        delete headers.etag;
      }
      res.writeHead(answer.statusCode, headers);
      if (marked) {
        answer.once('end', () => res.end(`<script src="${EDIT_SCRIPT}"></script>`));
      }
      answer.pipe(res, { end: !marked });
    });
    upstream.on('error', (e) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      }
      res.end(`The site did not answer: ${e.message}`);
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  }

  /** Dev servers refuse host names they don't know, so they see their own. */
  headers(given, whole = false) {
    const headers = { ...given, host: `localhost:${this.server.port}` };
    if (whole) {
      // Something is added to the page, so it has to come as it is, and not from before.
      for (const name of ['accept-encoding', 'if-none-match', 'if-modified-since']) {
        delete headers[name];
      }
    }
    if (headers.origin) {
      headers.origin = `http://localhost:${this.server.port}`;
    }
    if (headers.cookie) {
      headers.cookie = headers.cookie.split(';').filter((c) => !APP_COOKIE.test(c.split('=')[0].trim())).join(';');
    }
    return headers;
  }

  /** Hot reload runs over a WebSocket. */
  upgrade(req, socket, head) {
    this.onUse();
    if (this.server.state !== 'running') {
      return socket.destroy();
    }
    const upstream = connect({ host: 'localhost', port: this.server.port });
    const close = () => (socket.destroy(), upstream.destroy());
    socket.on('error', close);
    upstream.on('error', close);
    upstream.on('connect', () => {
      const headers = Object.entries(this.headers(req.headers)).flatMap(([k, v]) => [v].flat().map((x) => `${k}: ${x}`));
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
      upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
  }
}

const EDIT_SCRIPT = '/__frontmatter/edit.js';

/** Runs in the site's own page, in the preview: tells the app what was clicked, so that it can
 *  go to that place in the text. It does nothing until the app around it asks. This function is
 *  sent as text, so it can't use anything from outside itself. */
function editInPreview() {
  document.currentScript?.remove();
  if (window.parent === window || window.__frontmatterEdit) {
    return;
  }
  window.__frontmatterEdit = true;
  const BLOCKS = 'h1, h2, h3, h4, h5, h6, p, li, dt, dd, td, th, figcaption, blockquote, pre';
  // These do something on the page itself.
  const OWN = 'button, input, select, textarea, label, summary, video, audio, iframe, [contenteditable]';
  const MARK = 'data-frontmatter-edit';
  let app = null;
  let marked = null;
  const mark = (el) => {
    if (el !== marked) {
      marked?.removeAttribute(MARK);
      el?.setAttribute(MARK, '');
      marked = el;
    }
  };
  /** What a click there is about: an image, or the text around it. */
  const at = (target) => {
    if (!(target instanceof Element) || target.closest(OWN)) {
      return null;
    }
    if (target.localName === 'img') {
      return target;
    }
    const own = [...target.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
    return target.closest(BLOCKS) ?? (own ? target : null);
  };
  addEventListener('message', (e) => {
    if (e.source !== window.parent || e.data?.type !== 'frontmatter:edit') {
      return;
    }
    app = e.data.on ? e.origin : null;
    mark(null);
    if (app && !document.adoptedStyleSheets.some((s) => s.frontmatter)) {
      const sheet = new CSSStyleSheet();
      sheet.frontmatter = true;
      sheet.replaceSync(`[${MARK}] { outline: 2px solid #0f8b8d !important; outline-offset: 3px !important; cursor: text !important; }`);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
  });
  document.addEventListener('mouseover', (e) => app && mark(at(e.target)), true);
  document.documentElement.addEventListener('mouseleave', () => mark(null));
  document.addEventListener('click', (e) => {
    const el = app && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey ? at(e.target) : null;
    // Someone who selects text wants to copy it.
    if (!el || String(getSelection())) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const said = { type: 'frontmatter:clicked', tag: el.localName, text: '', offset: 0 };
    if (el.localName === 'img') {
      Object.assign(said, { src: el.currentSrc || el.src, alt: el.alt });
    } else {
      const caret = document.caretPositionFromPoint?.(e.clientX, e.clientY);
      const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      const [node, offset] = caret ? [caret.offsetNode, caret.offset] : range ? [range.startContainer, range.startOffset] : [null, 0];
      const before = document.createRange();
      before.selectNodeContents(el);
      if (node && el.contains(node)) {
        before.setEnd(node, offset);
      } else {
        before.collapse(true);
      }
      Object.assign(said, { text: el.textContent.slice(0, 5000), offset: before.toString().length });
    }
    window.parent.postMessage(said, app);
  }, true);
}

/** Run a program to its end, with its whole process group stopped on a timeout. */
function run(command, args, { cwd, env, timeout, onText, onStart, running, limit = MAX_OUTPUT }) {
  return new Promise((ok, no) => {
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    onStart?.(child);
    running?.add(child);
    child.once('error', () => running?.delete(child)).once('close', () => running?.delete(child));
    const out = { stdout: [], stderr: [] };
    const size = { stdout: 0, stderr: 0 };
    let timedOut = false;
    const timer = timeout && setTimeout(() => ((timedOut = true), void killGroup(child)), timeout);
    for (const name of ['stdout', 'stderr']) {
      child[name].on('data', (d) => {
        onText?.(String(d));
        if ((size[name] += d.length) <= limit) {
          out[name].push(d);
        }
      });
    }
    child.once('error', (e) => (clearTimeout(timer), no(e.code === 'ENOENT' ? new Error(`"${basename(command)}" is not available here.`) : e)));
    child.once('close', (code) => {
      clearTimeout(timer);
      ok({ code, timedOut, stdout: Buffer.concat(out.stdout).toString('utf8'), stderr: Buffer.concat(out.stderr).toString('utf8') });
    });
  });
}

async function killGroup(child) {
  const signal = (s) => {
    try {
      process.kill(-child.pid, s);
      return true;
    } catch {
      return false;
    }
  };
  if (!child.pid || !signal('SIGTERM')) {
    return;
  }
  for (let i = 0; i < 30 && signal(0); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  signal('SIGKILL');
}

async function waitForPort(port, wanted) {
  for (let i = 0; i < 300 && wanted(); i++) {
    const open = await new Promise((r) => {
      const s = connect({ host: 'localhost', port }, () => (s.destroy(), r(true)));
      s.once('error', () => r(false));
    });
    if (open) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/** The address the running site is shown on: a server of its own that passes requests on. */
export async function servePreview(ws, host = '127.0.0.1', port = 0) {
  ws.preview = createServer((req, res) => ws.proxy(req, res)).on('upgrade', (req, socket, head) => ws.upgrade(req, socket, head));
  await new Promise((ok, no) => (ws.preview.once('error', no), ws.preview.listen(port, host, ok)));
  ws.previewPort = ws.preview.address().port;
  return ws;
}

/**
 * Serve workspaces over HTTP.
 * @param {{ folder: string, key?: string, port?: number, previewPort?: number, host?: string, idle?: number }} options
 *   `key` is required unless nothing but the app can reach the port, as in a container.
 *   `previewPort` is fixed in a container; on a computer each workspace gets its own.
 */
export async function startRunner({ folder, key, port = 0, previewPort = 0, host = '127.0.0.1', idle = 30 * 60_000 }) {
  await mkdir(folder, { recursive: true });
  const base = await realpath(folder);
  const workspaces = new Map();

  const workspace = async (id) => {
    const known = workspaces.get(id);
    if (known) {
      return known;
    }
    const ws = new Workspace(join(base, id), { onUse: () => (ws.used = Date.now()) });
    ws.used = Date.now();
    workspaces.set(id, ws);
    await servePreview(ws, host, previewPort);
    return ws;
  };

  const allowed = (given) => {
    if (!key) {
      return true;
    }
    const [a, b] = [Buffer.from(String(given ?? '')), Buffer.from(key)];
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const api = createServer(async (req, res) => {
    const send = (status, value) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(value)));
    const url = new URL(req.url, 'http://runner');
    if (url.pathname === '/health') {
      return send(200, { ok: true });
    }
    if (!allowed(req.headers['x-runner-key'])) {
      return send(403, { error: 'Not allowed.' });
    }
    const m = /^\/w\/([a-z0-9]{8,40})\/([a-z-]+)$/.exec(url.pathname);
    if (!m) {
      return send(404, { error: 'Unknown request.' });
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        if ((size += c.length) > MAX_BODY) {
          return send(413, { error: 'Too large.' });
        }
        chunks.push(c);
      }
      const body = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      const ws = await workspace(m[1]);
      ws.used = Date.now();
      switch (`${req.method} ${m[2]}`) {
        case 'GET status':
          return send(200, ws.status(Number(url.searchParams.get('after')) || 0));
        case 'POST open':
          ws.open(body);
          return send(200, ws.status());
        case 'POST files':
          if (ws.phase === 'ready') {
            await ws.queue(() => ws.write(body.files));
          }
          return send(200, { ok: ws.phase === 'ready' });
        case 'POST script':
          return send(200, ws.script(body));
        case 'POST undo':
          await ws.queue(() => ws.undo(body.id, body.paths));
          return send(200, { ok: true });
        case 'GET job':
          return send(200, ws.jobs.get(url.searchParams.get('id') ?? '') ?? { done: true, error: 'This script run is not known here.' });
        case 'POST restart':
          await ws.queue(() => (ws.phase === 'ready' ? ws.startServer() : undefined));
          return send(200, ws.status());
        case 'POST stop':
          await ws.stopServer();
          return send(200, ws.status());
        default:
          return send(404, { error: 'Unknown request.' });
      }
    } catch (e) {
      send(400, { error: e.message });
    }
  });
  await new Promise((ok, no) => (api.once('error', no), api.listen(port, host, ok)));

  const timer = setInterval(() => {
    for (const ws of workspaces.values()) {
      if (ws.child && Date.now() - ws.used > idle) {
        ws.log('runner', 'Stopped: nobody used the site for a while.');
        void ws.stopServer();
      }
    }
  }, 30_000);
  timer.unref();

  const close = async () => {
    clearInterval(timer);
    await Promise.all([...workspaces.values()].map(async (ws) => {
      await ws.close();
      ws.preview.closeAllConnections();
      ws.preview.close();
    }));
    api.closeAllConnections();
    await new Promise((r) => api.close(r));
  };
  return { url: `http://${host}:${api.address().port}`, close, workspaces };
}

// Started directly: this is the container.
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const runner = await startRunner({ folder: process.env.RUNNER_FOLDER ?? '/workspace', port: 8080, previewPort: 8081, host: '0.0.0.0' });
  const stop = () => void runner.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
