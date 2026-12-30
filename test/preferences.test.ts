import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Preferences } from '../src/core/preferences';
import { startLocal } from '../src/local/server';

let dataDir: string;
beforeEach(() => void (dataDir = mkdtempSync(join(tmpdir(), 'frontmatter-preferences-'))));
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

/** Which versions the app looks for after it starts as this version. */
async function channelAs(version: string) {
  let told: Preferences | undefined;
  const app = await startLocal({ dataDir, ui: dataDir, key: 'k', version, aiTools: [], host: { prefer: (p) => void (told = p) } });
  await app.close();
  return told!.channel;
}

it('keeps giving test versions to who installed one, also after the release', async () => {
  expect(await channelAs('0.2.0-beta.1')).toBe('beta');
  expect(JSON.parse(readFileSync(join(dataDir, 'preferences.json'), 'utf8')).channel).toBe('beta');
  expect(await channelAs('0.2.0')).toBe('beta');
});

it('leaves what someone chose, and gives everyone else only releases', async () => {
  expect(await channelAs('0.2.0')).toBe('stable');
  writeFileSync(join(dataDir, 'preferences.json'), JSON.stringify({ channel: 'stable', theme: 'dark' }));
  expect(await channelAs('0.2.0-beta.1')).toBe('stable');
});
