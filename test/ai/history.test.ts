import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AiHistory, isKey, type KeptTurn, told } from '../../src/local/ai/history';

let folder = '';
let history: AiHistory;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'fm-history-'));
  history = new AiHistory(folder);
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const me = (text: string, quotes: string[] = []): KeptTurn => ({ kind: 'me', text, quotes });
const KEY = (n: number) => `chat-key-${n}`;

it('keeps a chat, and what the tool calls it until there is another tool', async () => {
  await history.keep('site', { key: KEY(1), path: 'a.md', turns: [me('Shorter,\n please')] }, { toolId: 'claude', tool: 'Claude Code', conversation: 'c1' });
  await history.keep('site', { key: KEY(1), path: 'b.md', turns: [me('Shorter,\n please'), { kind: 'tool-text', text: 'Done.' }] }, null);
  expect(await history.read('site', KEY(1))).toMatchObject({ title: 'Shorter, please', path: 'b.md', toolId: 'claude', conversation: 'c1', turns: [{}, { text: 'Done.' }] });
  await history.keep('site', { key: KEY(1), path: 'b.md', turns: [me('x')] }, { toolId: 'gemini', tool: 'Gemini', conversation: undefined });
  expect((await history.read('site', KEY(1)))?.conversation).toBeUndefined();
  expect(await history.list('other')).toEqual([]);
  await history.remove('site', KEY(1));
  expect(await history.list('site')).toEqual([]);
});

it('has the newest first, no more than 100, and leaves out a file that is broken', async () => {
  for (let n = 0; n < 102; n++) {
    await history.keep('site', { key: KEY(n), path: 'a.md', turns: [me(`Question ${n}`)] }, null);
    if (n === 0 || n === 100) {
      // Two at the same moment have no order.
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  const list = await history.list('site');
  expect(list).toHaveLength(100);
  expect(list[0].title).toBe('Question 101');
  expect(list.some((c) => c.title === 'Question 0')).toBe(false);
  await writeFile(join(folder, 'site', `${list[0].key}.json`), '{"key":');
  expect(await history.list('site')).toHaveLength(99);
  expect((await readdir(join(folder, 'site'))).some((n) => n.endsWith('.tmp'))).toBe(false);
});

it('tells another tool what was said, and the last of it when that is a lot', () => {
  expect(told([])).toBe('');
  expect(told([me('Better?', ['one\ntwo']), { kind: 'thought', text: 'Hmm' }, { kind: 'tool-text', text: 'Yes.' }])).toContain('<earlier>\nMe: > one\n> two\nBetter?\n\nYou: Yes.\n</earlier>');
  const long = told([me('first'), { kind: 'tool-text', text: 'x'.repeat(100_000) }, me('last')]);
  expect(long.length).toBeLessThan(61_000);
  expect(long).toContain('Me: last');
  expect(long).not.toContain('Me: first');
});

it('takes no key that could lead to another folder', () => {
  expect(isKey(crypto.randomUUID())).toBe(true);
  for (const key of ['../../../x', 'a/b/c/d/e/f', 'short', '', null, '........']) {
    expect(isKey(key)).toBe(false);
  }
});
