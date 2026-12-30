// Names of branches, from what someone types.

import { clean } from './media';

/** Where the version of this app on the web kept its drafts. Those are not branches to work on. */
export const DRAFTS = 'frontmatter-drafts/';

/** A name Git and GitHub accept: “Summer redesign!” is `summer-redesign`. Empty when nothing is left. */
export const branchName = (typed: string): string =>
  typed
    .split('/')
    .map((part) => clean(part.trim().toLowerCase()).replace(/\.{2,}/g, '.').replace(/(\.lock)+$/, '').replace(/[-.]+$/, ''))
    .filter(Boolean)
    .join('/')
    .slice(0, 100)
    .replace(/[-./]+$/, '');

/** Why a branch can't get this name, or ''. */
export function branchProblem(name: string, existing: string[]): string {
  if (!name) {
    return 'Use letters or numbers for the name.';
  }
  if (name === 'head' || `${name}/`.startsWith(DRAFTS)) {
    return 'This name has a meaning of its own. Choose another one.';
  }
  // Git keeps them as files and folders, so that names in other capitals, or inside another one, clash.
  const [wanted, taken] = [name.toLowerCase(), existing.map((e) => e.toLowerCase())];
  if (taken.includes(wanted)) {
    return 'There already is a branch with this name.';
  }
  const near = taken.find((t) => t.startsWith(`${wanted}/`) || wanted.startsWith(`${t}/`));
  return near ? `This is too much like “${near}”. Choose another name.` : '';
}
