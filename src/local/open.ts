// Leaving the app for the folder itself: showing a file where it is, and a terminal that
// starts in the folder.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Terminal } from '../core/types';
import { findOnPath } from './ai/tools';
import { BadRequest } from './project';

/** Start a program that stays when this app is closed. */
export type Launch = (program: string, args: string[], cwd: string) => Promise<void>;
export const launch: Launch = (program, args, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, detached: true, stdio: 'ignore' });
    child.once('error', () => reject(new BadRequest(`“${program}” could not be started.`)));
    child.once('spawn', () => (child.unref(), resolve()));
  });

const MAC = ['iTerm', 'Ghostty', 'Warp', 'WezTerm', 'Hyper'];
const LINUX = ['x-terminal-emulator', 'gnome-terminal', 'konsole', 'xfce4-terminal', 'kitty', 'alacritty', 'xterm'];

/** The terminals on this computer. The system's own comes first. */
export async function terminals(platform: NodeJS.Platform = process.platform): Promise<Terminal[]> {
  if (platform === 'darwin') {
    const there = MAC.filter((name) => ['/Applications', join(homedir(), 'Applications')].some((dir) => existsSync(join(dir, `${name}.app`))));
    return ['Terminal', ...there].map((name) => ({ id: name, name }));
  }
  if (platform === 'win32') {
    return [...((await findOnPath('wt')) ? [{ id: 'wt', name: 'Windows Terminal' }] : []), { id: 'cmd', name: 'Command Prompt' }];
  }
  const first = (await Promise.all(LINUX.map(async (name) => ((await findOnPath(name)) ? name : null)))).find(Boolean);
  return first ? [{ id: first, name: 'the terminal' }] : [];
}

/** What starts a terminal in the folder it is started from. */
export function terminalCommand(id: string, folder: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === 'darwin') {
    return ['open', ['-a', id, folder]];
  }
  // No path in the command: a folder can have a name that means something there.
  return platform === 'win32' ? (id === 'wt' ? ['wt.exe', ['-d', '.']] : ['cmd.exe', ['/c', 'start', 'cmd.exe']]) : [id, []];
}

export async function openTerminal(folder: string, wanted: string, run: Launch = launch): Promise<void> {
  const known = await terminals();
  const chosen = known.find((t) => t.id === wanted) ?? known[0];
  if (!chosen) {
    throw new BadRequest('No terminal was found on this computer.');
  }
  await run(...terminalCommand(chosen.id, folder), folder);
}

/** Show a file or folder where it is. Nothing is opened: a file can be a program. */
export async function show(root: string, file: string | null, run: Launch = launch, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform === 'darwin') {
    return run('open', file ? ['-R', file] : ['-a', 'Finder', root], root);
  }
  if (platform === 'win32') {
    return run('explorer.exe', file ? [`/select,${file}`] : ['.'], root);
  }
  return run('xdg-open', [file ? dirname(file) : root], root);
}

/** Open a file in the program this computer has for it. Only for files that can't be a program. */
export async function openFile(root: string, file: string, run: Launch = launch, platform: NodeJS.Platform = process.platform): Promise<void> {
  return run(platform === 'darwin' ? 'open' : platform === 'win32' ? 'explorer.exe' : 'xdg-open', [file], root);
}
