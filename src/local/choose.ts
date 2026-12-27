// Choosing a file or folder of the site in the computer's own dialog.

import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { join as inSite } from '../core/paths';
import { BadRequest, type Project } from './project';
import type { Host } from './server';

/** The path in the site of what the person chose, or null when they changed their mind.
 *  `from`: the path that is set now, which the dialog opens at when it is there. */
export async function choosePath(project: Project, host: Host, kind: 'file' | 'folder', from: string, extensions: string[]): Promise<string | null> {
  const root = await realpath(project.root);
  let start = join(root, inSite(from) ?? '');
  while (start !== root && !(await stat(start).catch(() => null))) {
    start = dirname(start);
  }
  const title = kind === 'file' ? 'Choose a file of your site' : 'Choose a folder of your site';
  const picked = await (kind === 'file' ? host.pickFile?.(title, start, extensions) : host.pickFolder?.(title, start));
  if (!picked) {
    return null;
  }
  // First as it was chosen: a folder of the site can be a link to another place.
  for (const [base, path] of [[project.root, picked], [root, picked], [root, await realpath(picked).catch(() => picked)]]) {
    const inside = relative(base, path);
    if (inside === '') {
      throw new BadRequest('This is the folder of the site itself. Choose one inside it.');
    }
    if (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) {
      return inside.split(sep).join('/');
    }
  }
  throw new BadRequest(`Choose a ${kind} inside the folder of this site, “${project.name}”.`);
}
