// The AI help of the desktop app, as the window asks for it. It drives a command-line tool
// the person has installed and signed in to, so the app itself holds no key or account.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AiError, AiSessions } from './ai/sessions';
import { type AiToolSpec, detectTools } from './ai/tools';
import { BadRequest, type Project } from './project';

interface Prefs {
  tool?: string;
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
    return { tool, model: tool.id === p.tool ? p.model || undefined : undefined };
  };
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

  return {
    closeAll: () => sessions.closeAll(),
    async state(again = false) {
      const [all, p] = [await tools(again), await read()];
      const tool = all.find((t) => t.id === p.tool && t.found) ?? all.find((t) => t.found);
      return { tools: all.map(({ id, name, found: there, version, reason }) => ({ id, name, found: there, version, reason })), tool: tool?.id ?? null, model: p.model ?? '' };
    },
    async choose(given: Record<string, unknown>) {
      const all = await tools();
      const tool = text(given.tool, 100);
      if (tool && !all.some((t) => t.id === tool)) {
        throw new BadRequest('This tool is not known.');
      }
      prefs = { tool: tool || undefined, model: text(given.model, 200) || undefined };
      await mkdir(dataDir, { recursive: true });
      await writeFile(file, `${JSON.stringify(prefs, null, 2)}\n`);
      return { ok: true };
    },
    /** One question with one answer: a title, a description, tags. */
    async ask(project: Project, given: Record<string, unknown>) {
      const prompt = text(given.prompt, 200_000);
      if (!prompt.trim()) {
        throw new BadRequest('There is nothing to ask.');
      }
      const { tool, model } = await chosen();
      return sessions.ask({ tool, cwd: project.root, prompt, model });
    },
    async open(project: Project) {
      const { tool, model } = await chosen();
      const pages = new Map<string, string>();
      const opened = await sessions.open({ tool, cwd: project.root, model, readFile: async (path) => pages.get(path) ?? (await project.page(path))?.text ?? null });
      unsaved.set(opened.id, pages);
      return { ...opened, tool: tool.name };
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
    async model(given: Record<string, unknown>) {
      return { ok: await sessions.setModel(text(given.id, 100), text(given.model, 200)) };
    },
    async close(given: Record<string, unknown>) {
      const id = text(given.id, 100);
      unsaved.delete(id);
      await sessions.close(id).catch(() => {});
      return { ok: true };
    },
  };
}
