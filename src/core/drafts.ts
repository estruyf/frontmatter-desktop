// Drafts: versions of a page that are saved on GitHub but not published. Each one is a
// branch next to the published one. What it belongs to is in its commit message, so there is
// nothing to keep anywhere else.

import { basename, isSafePath, isUploadable, isWritablePath } from './paths';

export const DRAFTS = 'frontmatter-drafts/';

export interface DraftInfo {
  path: string;
  /** The branch it will be published to. */
  branch: string;
  /** The published version it started from; null for a new page. */
  base: string | null;
  /** New images that come with it. */
  images: string[];
}

/** One branch per page, the same for everyone who works on it. */
export async function draftBranch(branch: string, path: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${branch}\n${path}`)));
  const hash = [...digest.slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const name = basename(path).replace(/\.\w+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '');
  return `${DRAFTS}${name || 'page'}-${hash}`;
}

/** `[skip ci]` keeps a workflow that runs on every push from deploying a draft. */
export const draftMessage = (title: string, { path, branch, base, images }: DraftInfo) =>
  [
    `Draft of “${title.replace(/\s+/g, ' ').trim().slice(0, 200)}” [skip ci]`,
    '',
    `Frontmatter-Page: ${path}`,
    `Frontmatter-Branch: ${branch}`,
    `Frontmatter-Base: ${base ?? 'new'}`,
    ...images.map((i) => `Frontmatter-Image: ${i}`),
  ].join('\n');

/** null for any other commit. */
export function readDraftMessage(message: string): DraftInfo | null {
  const last = message.trim().split(/\n\s*\n/).at(-1) ?? '';
  const all = (name: string) => [...last.matchAll(new RegExp(`^Frontmatter-${name}: (.+)$`, 'gm'))].map((m) => m[1].trim());
  const [path] = all('Page');
  const [branch] = all('Branch');
  const [base] = all('Base');
  const images = all('Image');
  const valid = path && branch && isWritablePath(path) && !isUploadable(path) && /^(new|[0-9a-f]{40})$/.test(base ?? '') && images.every((i) => isSafePath(i) && isUploadable(i));
  return valid ? { path, branch, base: base === 'new' ? null : base, images } : null;
}
