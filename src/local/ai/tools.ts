// The AI tools the app can work with: command-line tools the person installed and signed in
// to themselves. Finding one is a look on the PATH: nothing is started but `--version`.

import { execFile } from 'node:child_process';
import { access, constants, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

export interface AiToolSpec {
  id: string;
  name: string;
  /** The program: a name to find on the PATH, or a full path. */
  command: string;
  /** What makes it speak the protocol (`--acp`). */
  args: string[];
  /** Claude Code has a way of its own to be spoken to; every other tool speaks ACP. */
  speaks?: 'claude';
}

export interface AiTool extends AiToolSpec {
  found: boolean;
  /** Where the program is, when found. */
  path?: string;
  version?: string;
  /** Why it can't be used, in words for the person. */
  reason?: string;
}

export const KNOWN_TOOLS: AiToolSpec[] = [
  { id: 'copilot', name: 'GitHub Copilot', command: 'copilot', args: ['--acp'] },
  { id: 'gemini', name: 'Gemini', command: 'gemini', args: ['--acp'] },
  { id: 'antigravity', name: 'Antigravity', command: 'agy', args: ['acp'] },
  // The person's own Claude Code, started as it is and signed in to by them in a terminal.
  { id: 'claude', name: 'Claude Code', command: 'claude', args: [], speaks: 'claude' },
];

const VERSION_TIMEOUT_MS = 3000;

/** Folders tools are installed in that an app started from the Dock doesn't have on its PATH. */
export function usualFolders(env: NodeJS.ProcessEnv): string[] {
  const home = env.HOME || env.USERPROFILE || homedir();
  if (process.platform === 'win32') {
    return [env.APPDATA ? join(env.APPDATA, 'npm') : '', join(home, '.local', 'bin')].filter(Boolean);
  }
  return ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.local', 'bin'), join(home, 'bin'), join(home, '.npm-global', 'bin'), join(home, '.bun', 'bin'), join(home, '.volta', 'bin'), join(home, '.deno', 'bin')];
}

const pathKey = (env: NodeJS.ProcessEnv) => Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';

function searchPath(env: NodeJS.ProcessEnv, usual = true): string[] {
  const own = (env[pathKey(env)] ?? '').split(delimiter).filter(Boolean);
  return [...new Set([...own, ...(usual ? usualFolders(env) : [])])];
}

async function runnable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) {
      return false;
    }
    await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The full path of a program, or null when it isn't on the PATH or, with `usual`, in one of the usual folders. */
export async function findOnPath(command: string, env: NodeJS.ProcessEnv = process.env, usual = true): Promise<string | null> {
  if (!command || command.includes('\0')) {
    return null;
  }
  const endings = process.platform === 'win32' ? ['', ...(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
  const folders = isAbsolute(command) || /[\\/]/.test(command) ? [''] : searchPath(env, usual);
  for (const folder of folders) {
    for (const ending of endings) {
      const path = folder ? join(folder, command + ending) : command + ending;
      if (await runnable(path)) {
        return path;
      }
    }
  }
  return null;
}

/** The environment a tool runs with: the usual folders and its own are on the PATH, so that
 *  a tool written for Node finds the `node` that was installed next to it. */
export function toolEnv(env: NodeJS.ProcessEnv = process.env, toolPath?: string): NodeJS.ProcessEnv {
  const key = pathKey(env);
  const folders = [...new Set([...(toolPath && isAbsolute(toolPath) ? [dirname(toolPath)] : []), ...searchPath(env)])];
  return { ...env, [key]: folders.join(delimiter) };
}

function version(path: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = execFile(path, ['--version'], { timeout: VERSION_TIMEOUT_MS, env: toolEnv(env, path), windowsHide: true, maxBuffer: 100_000 }, (error, stdout) => {
      resolve(error ? undefined : /\d+\.\d+(\.\d+)?[\w.+-]*/.exec(stdout)?.[0].replace(/\.$/, ''));
    });
    // Nothing to answer, should it ask.
    child.stdin?.end();
  });
}

/**
 * Which tools are on this computer: the known ones, and the person's own (`custom`), which
 * replace a known one with the same id. Without `versions` nothing at all is started; without
 * `usualFolders` only the PATH is looked at.
 */
export async function detectTools(env: NodeJS.ProcessEnv = process.env, { custom = [], versions = true, usualFolders: usual = true }: { custom?: AiToolSpec[]; versions?: boolean; usualFolders?: boolean } = {}): Promise<AiTool[]> {
  const own = custom.filter((tool) => tool && tool.id && tool.command).map((tool): AiToolSpec => ({ id: tool.id, name: tool.name || tool.id, command: tool.command, args: Array.isArray(tool.args) ? tool.args.map(String) : [], ...(tool.speaks ? { speaks: tool.speaks } : {}) }));
  const taken = new Set(own.map((tool) => tool.id));
  return Promise.all(
    [...KNOWN_TOOLS.filter((tool) => !taken.has(tool.id)), ...own].map(async (tool): Promise<AiTool> => {
      const path = await findOnPath(tool.command, env, usual);
      if (!path) {
        return { ...tool, found: false, reason: `${tool.name} is not installed on this computer.` };
      }
      const found = versions ? await version(path, env) : undefined;
      return { ...tool, found: true, path, ...(found ? { version: found } : {}) };
    }),
  );
}
