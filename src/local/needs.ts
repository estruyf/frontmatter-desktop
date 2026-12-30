// What the app needs on this computer: Git, a name for it to sign with, a sign-in at GitHub and
// Node. Looked at when the app is opened for the first time, and when someone asks.

import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Need } from '../core/types';
import { findOnPath, toolEnv } from './ai/tools';
import { gitProgram } from './files';
import { BadRequest } from './project';

/** What the newest Astro asks for, which is what a new blog is made with. */
export const NODE = '22.23.4';

export function isOlder(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0));
  const at = [0, 1, 2].find((i) => (a[i] ?? 0) !== (b[i] ?? 0));
  return at !== undefined && (a[at] ?? 0) < (b[at] ?? 0);
}

interface Ran {
  ok: boolean;
  out: string;
}

/** Run something and wait a while for it. One that takes longer is left to finish: a tool that
 *  is renewing a sign-in can lose it when it is stopped halfway. */
function ask(program: string, args: string[], env: NodeJS.ProcessEnv, { input = '', wait = 8000 } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, out: '' }), wait);
    const child = execFile(program, args, { cwd: homedir(), env, windowsHide: true, maxBuffer: 1_000_000 }, (error, out) => {
      clearTimeout(timer);
      resolve({ ok: !error, out: String(out) });
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

/** Never a question in a terminal nobody sees, and never a window that asks for a password. */
export const quiet = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...toolEnv(env), GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never', LC_ALL: 'C' });

/** Whether Git can sign in at GitHub, now and without asking. What it would sign in with is
 *  only looked at here: it is not kept, shown or sent. */
async function canSignIn(git: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  const { ok, out } = await ask(git, ['credential', 'fill'], quiet(env), { input: 'protocol=https\nhost=github.com\n\n' });
  return ok && /^password=./m.test(out);
}

const hasSshKey = async (env: NodeJS.ProcessEnv) => (await readdir(join(env.HOME || homedir(), '.ssh')).catch(() => [])).some((f) => /^id_.*\.pub$/.test(f));

/** `quick`: only whether the programs are there. */
export async function needs(env: NodeJS.ProcessEnv = process.env, { quick = false, usual = true } = {}): Promise<Need[]> {
  const found = gitProgram(env);
  const [git, node, gh] = await Promise.all([found ? findOnPath(found, env, usual) : null, findOnPath('node', env, usual), findOnPath('gh', env, usual)]);
  const version = async (program: string | null) => (program ? /\d+\.\d+(\.\d+)?/.exec((await ask(program, ['--version'], quiet(env))).out)?.[0] : undefined);
  const [gitVersion, nodeVersion] = await Promise.all([quick ? undefined : version(git), version(node)]);
  const programs: Need[] = [
    { id: 'git', state: git ? 'ok' : 'missing', version: gitVersion, install: !git && process.platform === 'darwin' && !env.FM_GIT },
    { id: 'node', state: !node ? 'missing' : nodeVersion && isOlder(nodeVersion, NODE) ? 'old' : 'ok', version: nodeVersion, wants: NODE },
  ];
  if (quick || !git) {
    return programs;
  }
  const [name, email, signed, key] = await Promise.all([ask(git, ['config', '--get', 'user.name'], quiet(env)), ask(git, ['config', '--get', 'user.email'], quiet(env)), canSignIn(git, env), hasSshKey(env)]);
  const known = [name.out.trim(), email.out.trim()];
  return [
    programs[0],
    { id: 'name', state: known.every(Boolean) ? 'ok' : 'missing', name: known[0], email: known[1] },
    { id: 'github', state: signed ? 'ok' : key ? 'key' : 'missing', install: !signed && !!gh },
    programs[1],
  ];
}

/** Tell Git who writes. It goes with every version that is kept. */
export async function setName(name: string, email: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const [who, at] = [name.trim(), email.trim()];
  if (!who || !/^[^\s@<>]+@[^\s@<>]+$/.test(at) || /[\n\r<>]/.test(who)) {
    throw new BadRequest('Fill in your name and an email address.');
  }
  const git = gitProgram(env);
  for (const [key, value] of [['user.name', who], ['user.email', at]]) {
    if (!git || !(await ask(git, ['config', '--global', key, value], quiet(env))).ok) {
      throw new BadRequest('Git could not keep your name. Is its settings file (.gitconfig) in use or read-only?');
    }
  }
}

/** Apple's own installer for Git and what comes with it. It opens a window of its own. */
export async function installGit(): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new BadRequest('Get Git from git-scm.com.');
  }
  await ask('/usr/bin/xcode-select', ['--install'], process.env);
}

/** Signing in at GitHub with its own command-line tool: it gives a code, which the person
 *  enters on GitHub's page. The app never sees a password. */
export class GitHubSignIn {
  private child: ChildProcess | null = null;
  private state: { code: string; url: string; done: boolean; error: string } = { code: '', url: '', done: false, error: '' };

  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly usual = true) {}

  async start() {
    this.stop();
    const gh = await findOnPath('gh', this.env, this.usual);
    if (!gh) {
      throw new BadRequest('GitHub’s command-line tool is not on this computer.');
    }
    const env = { ...quiet(this.env), NO_COLOR: '1', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' };
    const child = spawn(gh, ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'], { cwd: homedir(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const state = (this.state = { code: '', url: '', done: false, error: '' });
    this.child = child;
    let said = '';
    const read = (text: string) => {
      said = (said + text).slice(-10_000);
      state.code ||= /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(said)?.[0] ?? '';
      state.url ||= /https:\/\/github\.com\/login\/device\b/.exec(said)?.[0] ?? '';
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.stderr.setEncoding('utf8').on('data', read);
    const failed = (why: string) => Object.assign(state, { done: true, error: why });
    child.once('error', () => failed('GitHub’s command-line tool could not be started.'));
    child.once('close', (code) => {
      if (this.child === child) {
        this.child = null;
      }
      if (code !== 0) {
        failed(said.trim().split('\n').pop()?.slice(0, 300) || 'Signing in did not work.');
        return;
      }
      // Git itself signs in through the same tool from now on.
      void ask(gh, ['auth', 'setup-git', '--hostname', 'github.com'], env).then(({ ok }) => (ok ? Object.assign(state, { done: true }) : failed('You are signed in, but Git could not be told to use it. Run “gh auth setup-git” in a terminal.')));
    });
    for (let i = 0; i < 100 && !state.code && !state.done; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    return this.status();
  }

  status() {
    return { ...this.state, url: this.state.url || (this.state.code ? 'https://github.com/login/device' : '') };
  }

  stop() {
    this.child?.kill();
    this.child = null;
  }
}
