// The site's settings file: what is in it, what a new one could start with, and saving it.

import { findConfigFile } from '../core/config';
import { refuseSettings } from '../core/settings';
import { gatherSettings } from '../core/settingsInfo';
import type { SettingsInfo } from '../core/types';
import { commit, gh, base, openSite, readPage, readTexts, readTree } from './github';
import { BadRequest } from './respond';

export async function readSettingsInfo(token: string, owner: string, repo: string, branchArg?: string): Promise<SettingsInfo> {
  const info = await gh<{ default_branch: string; permissions?: { push?: boolean } }>(token, base(owner, repo));
  const branch = branchArg || info.default_branch;
  const own = await readTree(token, owner, repo, branch);
  const shas = new Map(own.files.map((f) => [f.path, f.sha]));
  const configPath = findConfigFile([...shas.keys()]);

  // With settings, content can also be in submodules; `openSite` finds those.
  const site = configPath ? await openSite(token, owner, repo, branch) : null;
  const texts: Record<string, string> = site?.texts ?? {};
  const paths = site ? [...site.files.keys()] : [...shas.keys()];
  const read = site?.read ?? (async (wanted: string[]) => void Object.assign(texts, await readTexts(token, owner, repo, wanted.filter((p) => shas.has(p) && texts[p] === undefined), shas)));

  return { branch, canPush: !!info.permissions?.push, sha: configPath ? shas.get(configPath)! : null, ...(await gatherSettings({ paths, texts, read, configPath })) };
}

export async function saveSettings(token: string, owner: string, repo: string, branch: string, path: string, baseSha: string | null, text: string, message: string) {
  const tree = await readTree(token, owner, repo, branch);
  const expected = findConfigFile(tree.files.map((f) => f.path)) ?? 'frontmatter.json';
  if (path !== expected) {
    throw new BadRequest(`The settings of this site are in “${expected}”.`);
  }
  const current = baseSha ? await readPage(token, owner, repo, branch, path) : null;
  // When it is not the version the edit started from, `commit` refuses it below.
  if (!current || current.sha === baseSha) {
    const refused = refuseSettings(current?.text ?? null, text);
    if (refused) {
      throw new BadRequest(refused);
    }
  }
  const { shas } = await commit(token, owner, repo, branch, [{ path, baseSha, content: text }], message);
  return { sha: shas[path] };
}

