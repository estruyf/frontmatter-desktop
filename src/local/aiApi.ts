// The AI help of the app, as the window asks for it. It drives a command-line tool
// the person has installed and signed in to, so the app itself holds no key or account.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isBold } from '../core/ai';
import { AiHistory, isKey, type KeptTurn, told } from './ai/history';
import { AiError, type AiOffers, AiSessions } from './ai/sessions';
import { type AiToolSpec, detectTools } from './ai/tools';
import { BadRequest, type Project } from './project';

/** For a question about the whole site. */
const LONG_MS = 5 * 60_000;

interface Chosen {
  model?: string;
  mode?: string;
  level?: string;
}
const KINDS = ['model', 'mode', 'level'] as const;
interface Prefs {
  tool?: string;
  /** What was chosen for each tool, by its id. */
  chosen?: Record<string, Chosen>;
  /** From before there was `chosen`: that of `tool`. */
  model?: string;
}

export interface AiOptions {
  dataDir: string;
  /** Tools besides the known ones; one with a known id replaces it. */
  tools?: AiToolSpec[];
}

export { AiError };
/** The status that fits what went wrong. */
export const aiStatus = (e: AiError) => ({ busy: 409, gone: 404, timeout: 504, limit: 429 } as Record<string, number>)[e.code] ?? 422;

export function createAi({ dataDir, tools: custom = [] }: AiOptions) {
  const sessions = new AiSessions();
  const history = new AiHistory(join(dataDir, 'chats'));
  /** Which tool answers in each chat. */
  const answers = new Map<string, { toolId: string; tool: string }>();
  /** What the questions that run have as an answer so far, by the name the window gave them. */
  const writing = new Map<string, string>();
  const file = join(dataDir, 'ai.json');
  let prefs: Prefs | null = null;
  /** For each chat, what the window has that is not on disk yet: the page being edited. */
  const unsaved = new Map<string, Map<string, string>>();
  let found: ReturnType<typeof detectTools> | null = null;

  const read = async (): Promise<Prefs> => (prefs ??= await readFile(file, 'utf8').then((t) => JSON.parse(t) as Prefs, () => ({})));
  const tools = (again = false) => (found = again || !found ? detectTools(process.env, { custom }) : found);
  /** The tool to use: the chosen one, or the first that is installed. */
  const chosen = async () => {
    const [all, p] = [await tools(), await read()];
    const tool = all.find((t) => t.id === p.tool && t.found) ?? all.find((t) => t.found);
    if (!tool) {
      throw new AiError('No AI tool was found on this computer. Install one, such as Claude Code, GitHub Copilot CLI or Gemini CLI, and sign in to it once.', 'notInstalled');
    }
    return { tool, ...chosenFor(p, tool.id) };
  };
  const chosenFor = (p: Prefs, id: string): Chosen => p.chosen?.[id] ?? (id === p.tool && p.model ? { model: p.model } : {});
  /** What tools let someone choose. Asking starts the tool, so once for each model is enough. */
  const offers = new Map<string, Promise<AiOffers>>();
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

  return {
    closeAll: () => sessions.closeAll(),
    async state(again = false) {
      const [all, p] = [await tools(again), await read()];
      const tool = all.find((t) => t.id === p.tool && t.found) ?? all.find((t) => t.found);
      return { tools: all.map(({ id, name, found: there, version, reason }) => ({ id, name, found: there, version, reason })), tool: tool?.id ?? null, chosen: tool ? chosenFor(p, tool.id) : {} };
    },
    async choose(given: Record<string, unknown>) {
      const [all, p] = [await tools(), await read()];
      const tool = text(given.tool, 100) || (all.find((t) => t.id === p.tool && t.found) ?? all.find((t) => t.found))?.id || '';
      if (tool && !all.some((t) => t.id === tool)) {
        throw new BadRequest('This tool is not known.');
      }
      const next = { ...chosenFor(p, tool) };
      for (const kind of KINDS) {
        if (typeof given[kind] === 'string') {
          next[kind] = text(given[kind], 200) || undefined;
        }
      }
      // Doing things without asking is for one chat, and not for all that come.
      if (next.mode && isBold({ id: next.mode, name: '' })) {
        next.mode = chosenFor(p, tool).mode;
      }
      prefs = { tool: tool || undefined, chosen: { ...p.chosen, [tool]: next } };
      await mkdir(dataDir, { recursive: true });
      await writeFile(file, `${JSON.stringify(prefs, null, 2)}\n`);
      return { ok: true };
    },
    /** The models, modes and levels of the tool in use, with the model that is chosen. */
    async offers() {
      const { tool, model } = await chosen();
      const key = `${tool.id} ${model ?? ''}`;
      const found = offers.get(key) ?? sessions.offers({ tool, model, cwd: dataDir });
      offers.set(key, found);
      try {
        return { ...(await found), tool: tool.id };
      } catch (e) {
        offers.delete(key);
        throw e;
      }
    },
    /** One question with one answer: a title, a description, tags. */
    async ask(project: Project, given: Record<string, unknown>) {
      const prompt = text(given.prompt, 200_000);
      if (!prompt.trim()) {
        throw new BadRequest('There is nothing to ask.');
      }
      const { tool, model, level } = await chosen();
      const as = text(given.as, 100);
      try {
        return await sessions.ask({ tool, cwd: project.root, prompt, model, level, ...(given.long === true ? { timeoutMs: LONG_MS } : {}), ...(as ? { onText: (said) => writing.set(as, said) } : {}) });
      } finally {
        writing.delete(as);
      }
    },
    /** What a question has as an answer so far. Empty when there is nothing yet, or it is done. */
    soFar: (as: string) => ({ text: writing.get(as) ?? '' }),
    async open(project: Project, given: Record<string, unknown>) {
      const { tool, model, level, mode } = await chosen();
      const pages = new Map<string, string>();
      const before = isKey(given.from) ? await history.read(project.id, given.from) : null;
      // Another tool knows nothing of it, so that one is told what was said.
      const from = before ? { conversation: before.toolId === tool.id ? before.conversation : undefined, earlier: told(before.turns) } : undefined;
      const opened = await sessions.open({ tool, from, cwd: project.root, model, level, mode: text(given.mode, 200) || mode, readFile: async (path) => pages.get(path) ?? (await project.page(path))?.text ?? null });
      unsaved.set(opened.id, pages);
      answers.set(opened.id, { toolId: tool.id, tool: tool.name });
      return { ...opened, tool: tool.name, toolId: tool.id };
    },
    send(given: Record<string, unknown>) {
      const id = text(given.id, 100);
      const pages = unsaved.get(id);
      // What is in the editor now, so the tool reads that and not the older file on disk.
      if (pages && typeof given.path === 'string' && typeof given.text === 'string') {
        pages.clear();
        pages.set(given.path, given.text);
      }
      sessions.send(id, text(given.prompt, 200_000));
      return { ok: true };
    },
    events: (id: string, after: number) => ({ ...sessions.events(id, after), ...sessions.choices(id) }),
    answer(given: Record<string, unknown>) {
      sessions.answer(text(given.id, 100), text(given.requestId, 200), typeof given.optionId === 'string' ? given.optionId : null);
      return { ok: true };
    },
    cancel(given: Record<string, unknown>) {
      sessions.cancel(text(given.id, 100));
      return { ok: true };
    },
    async pick(given: Record<string, unknown>) {
      const id = text(given.id, 100);
      const kind = KINDS.find((k) => k === given.kind);
      if (!kind) {
        throw new BadRequest('Invalid request.');
      }
      await sessions.choose(id, kind, text(given.value, 200));
      return sessions.choices(id);
    },
    async close(given: Record<string, unknown>) {
      const id = text(given.id, 100);
      unsaved.delete(id);
      answers.delete(id);
      await sessions.close(id).catch(() => {});
      return { ok: true };
    },
    /** The chats there were about this site, without what was said in them. */
    chats: (project: Project) => history.list(project.id),
    async kept(project: Project, key: string) {
      const found = isKey(key) ? await history.read(project.id, key) : null;
      if (!found) {
        throw new AiError('This chat is no longer on this computer.', 'gone');
      }
      return { key: found.key, turns: found.turns };
    },
    /** Keeps a chat as the window shows it now. `id`: the one that runs, if there is one. */
    async keep(project: Project, given: Record<string, unknown>) {
      const { key, turns } = given;
      if (!isKey(key) || !Array.isArray(turns) || turns.length > 10_000 || !turns.every((t) => !!t && typeof t === 'object' && typeof t.kind === 'string')) {
        throw new BadRequest('Invalid request.');
      }
      const id = text(given.id, 100);
      const [tool, conversation] = [answers.get(id), sessions.conversation(id)];
      await history.keep(project.id, { key, path: text(given.path, 1000), turns: turns as KeptTurn[] }, tool && conversation !== undefined ? { ...tool, conversation: conversation || undefined } : null);
      return { ok: true };
    },
    async drop(project: Project, given: Record<string, unknown>) {
      if (!isKey(given.key)) {
        throw new BadRequest('Invalid request.');
      }
      await history.remove(project.id, given.key);
      return { ok: true };
    },
  };
}
