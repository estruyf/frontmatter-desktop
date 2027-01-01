// The chats there were with an AI tool, kept in the app's own data folder: a file for each,
// in a folder for each site. What is shown in a chat is the window's business; here it is
// kept as it is, and only the words in it are read, to tell another tool what was said.

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** One thing in the chat, as the window shows it. */
export type KeptTurn = { kind: string; text?: string; quotes?: string[] } & Record<string, unknown>;

export interface KeptChat {
  key: string;
  /** How it started. */
  title: string;
  /** The page it was about last. */
  path: string;
  /** When something was said last. */
  at: string;
  /** The tool that answered last, and its own name for the conversation, to go on with it. */
  toolId?: string;
  tool?: string;
  conversation?: string;
  turns: KeptTurn[];
}
export type KeptSummary = Pick<KeptChat, 'key' | 'title' | 'path' | 'at' | 'tool'>;

/** For each site. The oldest go when there are more. */
const MAX_CHATS = 100;
/** How much of a chat another tool is told: the last of it says the most. */
const MAX_TOLD = 60_000;
const KEY = /^[\w-]{8,64}$/;
export const isKey = (key: unknown): key is string => typeof key === 'string' && KEY.test(key);

const isChat = (found: unknown, key: string): found is KeptChat => {
  const c = found as KeptChat | null;
  return !!c && typeof c === 'object' && c.key === key && [c.title, c.path, c.at].every((v) => typeof v === 'string') && Array.isArray(c.turns) && c.turns.every((t) => !!t && typeof t.kind === 'string');
};

/** What was said, for a tool that was not there. Empty when nothing was. */
export function told(turns: KeptTurn[]): string {
  const lines = turns.flatMap((t) => {
    if (t.kind === 'me') {
      return [`Me: ${[...(t.quotes ?? []).map((q) => q.replace(/^/gm, '> ')), t.text ?? ''].join('\n')}`];
    }
    return t.kind === 'tool-text' && t.text ? [`You: ${t.text}`] : [];
  });
  if (lines.length === 0) {
    return '';
  }
  const all = lines.join('\n\n');
  return `This goes on from an earlier conversation. This is what was said in it:\n\n<earlier>\n${all.length > MAX_TOLD ? `…${all.slice(-MAX_TOLD)}` : all}\n</earlier>\n\n`;
}

export class AiHistory {
  /** One change at a time, in the order they came. */
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly folder: string) {}

  private file = (site: string, key: string) => join(this.folder, site, `${key}.json`);

  private then<T>(work: () => Promise<T>): Promise<T> {
    const done = this.writing.then(work);
    this.writing = done.catch(() => {});
    return done;
  }

  private async load(site: string, key: string): Promise<KeptChat | null> {
    try {
      const found: unknown = JSON.parse(await readFile(this.file(site, key), 'utf8'));
      return isChat(found, key) ? found : null;
    } catch {
      return null;
    }
  }

  /** What is being written is waited for. */
  read(site: string, key: string): Promise<KeptChat | null> {
    return this.then(() => this.load(site, key));
  }

  private async all(site: string): Promise<KeptChat[]> {
    const names = await readdir(join(this.folder, site)).catch(() => [] as string[]);
    const keys = names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter(isKey);
    const found = await Promise.all(keys.map((key) => this.load(site, key)));
    return found.filter((c) => c !== null).sort((a, b) => b.at.localeCompare(a.at));
  }

  /** The newest first. */
  list(site: string): Promise<KeptSummary[]> {
    return this.then(async () => (await this.all(site)).map(({ key, title, path, at, tool }) => ({ key, title, path, at, tool })));
  }

  /** `tool`: who answers now. Without it, what was known about that stays. */
  keep(site: string, { key, path, turns }: Pick<KeptChat, 'key' | 'path' | 'turns'>, tool: Pick<KeptChat, 'toolId' | 'tool' | 'conversation'> | null): Promise<void> {
    return this.then(async () => {
      const before = await this.load(site, key);
      const first = turns.find((t) => t.kind === 'me')?.text ?? '';
      const next: KeptChat = { key, title: first.replace(/\s+/g, ' ').trim().slice(0, 200), path, at: new Date().toISOString(), ...(tool ?? { toolId: before?.toolId, tool: before?.tool, conversation: before?.conversation }), turns };
      await mkdir(join(this.folder, site), { recursive: true, mode: 0o700 });
      const file = this.file(site, key);
      await writeFile(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
      if (!before) {
        for (const old of (await this.all(site)).slice(MAX_CHATS)) {
          await rm(this.file(site, old.key), { force: true });
        }
      }
    });
  }

  remove(site: string, key: string): Promise<void> {
    return this.then(() => rm(this.file(site, key), { force: true }));
  }
}
