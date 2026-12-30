// An app started from the Dock gets almost no environment. Git, Node, the site's own tools
// and what they need, such as SSH_AUTH_SOCK, are in the one the person's shell has.

import { spawn } from 'node:child_process';
import { usualFolders } from './ai/tools';

const MARK = '__FRONT_MATTER_ENV__';
/** What belongs to that one shell, or to how this app was started. */
const SKIP = /^(ELECTRON_.*|PWD|OLDPWD|SHLVL|_|DISABLE_AUTO_UPDATE|TERM|TERM_PROGRAM.*|COLUMNS|LINES)$/;

/** Read what `env -0` printed between two marks; null when it is not there. */
export function parseEnv(out: string): Record<string, string> | null {
  const from = out.indexOf(MARK);
  const to = out.lastIndexOf(MARK);
  if (from < 0 || to <= from) {
    return null;
  }
  const env: Record<string, string> = {};
  for (const part of out.slice(from + MARK.length, to).split('\0')) {
    const at = part.indexOf('=');
    if (at > 0 && !SKIP.test(part.slice(0, at))) {
      env[part.slice(0, at)] = part.slice(at + 1);
    }
  }
  return env.PATH ? env : null;
}

/** Ask the shell. One that hangs, for instance because it waits for an answer, is left behind. */
function askShell(shell: string, wait: number): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(shell, ['-ilc', `printf ${MARK}; /usr/bin/env -0; printf ${MARK}`], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, DISABLE_AUTO_UPDATE: 'true' } });
    const done = () => {
      clearTimeout(timer);
      child.stdout.destroy();
      try {
        // With everything its start-up files began.
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // It is gone already.
      }
      child.unref();
      resolve(parseEnv(out));
    };
    const timer = setTimeout(done, wait);
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      out += text;
      if (out.indexOf(MARK) !== out.lastIndexOf(MARK)) {
        done();
      }
    });
    child.once('error', done);
    child.once('exit', () => setTimeout(done, 50));
  });
}

/** Give this process the environment of the person's shell. Never fails, never waits long. */
export async function useShellEnv(wait = 5000): Promise<void> {
  if (process.platform === 'win32') {
    return;
  }
  const found = await askShell(process.env.SHELL || '/bin/zsh', wait);
  Object.assign(process.env, found);
  // Without an answer, at least the folders where such programs usually are.
  const path = (process.env.PATH ?? '').split(':').filter(Boolean);
  process.env.PATH = [...new Set([...path, ...(found ? [] : usualFolders(process.env)), '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
  if (!process.env.LANG && !process.env.LC_ALL) {
    process.env.LANG = 'en_US.UTF-8';
  }
}
