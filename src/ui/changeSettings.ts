// A small change in the settings from somewhere else than the settings screen.

import { type SettingsSource, sourcesOf } from '../core/dataForm';
import type { Site } from '../core/types';
import { type ApiError, getSettings, saveSettings } from './api';

/** `waiting`: there are changes on the settings screen that are not saved, which would be lost. */
export async function changeSettings(site: Site, waiting: boolean, onSettings: (path: string, text: string) => Promise<void>, change: (sources: SettingsSource[]) => Array<{ path: string; text: string }>): Promise<number> {
  if (waiting) {
    throw new Error('You have changes under Site settings that are not saved. Save those first.');
  }
  // Read again, so that a change someone made in the meantime is not undone.
  const now = await getSettings(site);
  const changes = change(sourcesOf(now));
  try {
    for (const { path, text } of changes) {
      await saveSettings(site, { path, sha: path === now.path ? now.sha : now.others!.find((o) => o.path === path)!.sha }, text);
      await onSettings(path, text);
    }
  } catch (e) {
    throw (e as ApiError).status === 409 ? new Error('Someone changed the settings at the same time. Try it again.') : e;
  }
  return changes.length;
}
