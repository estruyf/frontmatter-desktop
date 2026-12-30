// The running site, as the screens see it: its state, and keeping its files in step with
// unsaved edits so that the preview shows them.

import { useCallback, useEffect, useRef, useState } from 'react';
import { isMedia, isWritablePath } from '../core/paths';
import { scriptFor } from '../core/config';
import type { FileChange, Script, Site } from '../core/types';
import { ApiError, workspaceGet, workspacePost } from './api';
import { brokenIn, type Draft, draftText, store, stored } from './site';

export interface Line {
  n: number;
  source: string;
  text: string;
}
interface Status {
  phase: 'new' | 'downloading' | 'installing' | 'ready' | 'failed';
  error: string | null;
  server: { state: 'off' | 'starting' | 'running' | 'failed'; base: string; error: string | null };
  command: string | null;
  preview: string | null;
  last: number;
  lines: Line[];
}
export interface RunSettings {
  start: string;
  prepare: string;
  /** Encrypted by the server; the browser only keeps it. */
  variables?: string;
  names?: string[];
}
export interface Target {
  path: string;
  data?: Record<string, unknown>;
  /** Given to the script as it is, instead of `data`. */
  text?: string;
}
export interface JobResult {
  id: string;
  done: boolean;
  error?: string;
  code: number;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  folder: string;
  changed: Array<{ path: string; base64: string | null }>;
  skipped: string[];
  /** What was printed for each page or file; a runner of before this has it only as one text. */
  finished?: number;
  outputs?: Array<{ path: string; code: number; stdout: string }>;
}

export interface Workspace {
  available: boolean;
  status: Status | null;
  lines: Line[];
  error: string;
  /** One word for the whole: what to show next to the button. */
  state: 'off' | 'busy' | 'running' | 'failed';
  ready: boolean;
  settings: RunSettings;
  saveSettings: (s: RunSettings) => void;
  open: () => Promise<void>;
  restart: () => Promise<void>;
  stop: () => Promise<void>;
  run: (script: Script, targets: Target[], answers: string[], onProgress?: (id: string, finished: number) => void) => Promise<JobResult>;
  /** Let a run stop after the page or file it is at. Only in the desktop app. */
  cancel: (id: string, now?: boolean) => Promise<void>;
  /** Put back these files as they were before a script ran. */
  undo: (id: string, paths: string[]) => Promise<void>;
  /** Give the running site the files that were just saved. */
  put: (files: FileChange[]) => void;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Sent = { path: string; content?: string | null; base64?: string };

export function useWorkspace(site: Site | null, drafts: Record<string, Draft>): Workspace {
  const [status, setStatus] = useState<Status | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const name = site ? `${site.owner}/${site.repo}` : '';
  const [settings, setSettings] = useState<RunSettings>({ start: '', prepare: '' });
  const last = useRef(0);
  const latest = useRef({ site, drafts, status });
  useEffect(() => {
    latest.current = { site, drafts, status };
  });
  const available = !!site?.runner;

  const refresh = useCallback(async () => {
    const { site: s } = latest.current;
    if (!s?.runner) {
      return;
    }
    const next = await workspaceGet<Status>(s, 'status', { after: String(last.current) });
    if (latest.current.site?.repo !== s.repo || latest.current.site.owner !== s.owner) {
      return;
    }
    // A new machine counts from the start again.
    const restarted = next.last < last.current;
    last.current = next.last;
    // Asked every few seconds: the same answer must not draw the whole app again.
    const { lines: _, ...state } = next;
    const key = JSON.stringify(state);
    setStatus((old) => {
      if (old) {
        const { lines: __, ...before } = old;
        if (JSON.stringify(before) === key) {
          return old;
        }
      }
      return next;
    });
    if (next.lines.length > 0 || restarted) {
      setLines((old) => {
        const seen = restarted ? 0 : (old.at(-1)?.n ?? 0);
        return [...(restarted ? [] : old), ...next.lines.filter((l) => l.n > seen)].slice(-2000);
      });
    }
  }, []);

  // A site that is still running from before is picked up again.
  useEffect(() => {
    setStatus(null);
    setLines([]);
    setError('');
    last.current = 0;
    if (name) {
      setSettings(stored(`run:${name}`, { start: '', prepare: '' }));
    }
    if (available) {
      void Promise.resolve().then(refresh).catch(() => {});
    }
  }, [name, available, refresh]);

  const busy = opening || status?.phase === 'downloading' || status?.phase === 'installing' || status?.server.state === 'starting';
  const alive = !!status && status.phase !== 'new';
  useEffect(() => {
    if (!available || (!alive && !busy)) {
      return;
    }
    let current = true;
    void (async () => {
      while (current) {
        await wait(busy ? 700 : 4000);
        // A tab in the background must not keep a machine awake.
        if (current && (busy || !document.hidden)) {
          await refresh().then(() => setError(''), (e: Error) => current && setError(e.message));
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [available, alive, busy, refresh]);

  const ready = status?.phase === 'ready' && !opening;

  // What the working copy holds for each path we wrote, so only changes are sent.
  const sent = useRef(new Map<string, string>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flight = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    flight.current = flight.current.catch(() => {}).then(async () => {
      const now = latest.current;
      if (!now.site || now.status?.phase !== 'ready') {
        return;
      }
      const files: Sent[] = [];
      const marks = new Map(sent.current);
      for (const [path, d] of Object.entries(now.drafts)) {
        // Half a line of front matter would stop the site from running.
        const text = brokenIn(d) ? null : draftText(d, now.site);
        if (text !== null && (marks.get(path) ?? (d.sha === null ? null : d.original)) !== text) {
          files.push({ path, content: text });
          marks.set(path, text);
        }
        for (const u of d.uploads.filter((x) => !marks.has(x.path))) {
          files.push({ path: u.path, base64: u.base64 });
          marks.set(u.path, '');
        }
      }
      // A new page that was thrown away again.
      for (const path of marks.keys()) {
        const known = now.drafts[path] || now.site.pages.some((p) => p.path === path) || marks.get(path) === '';
        if (!known) {
          files.push({ path, content: null });
          marks.delete(path);
        }
      }
      if (files.length > 0) {
        const { ok } = await workspacePost<{ ok: boolean }>(now.site, 'files', { files });
        if (ok) {
          sent.current = marks;
        }
      }
    });
    return flight.current;
  }, []);

  useEffect(() => {
    if (!ready) {
      sent.current = new Map();
      return;
    }
    timer.current = setTimeout(() => void flush().catch((e: Error) => setError(e.message)), 300);
    return () => clearTimeout(timer.current);
  }, [ready, drafts, flush]);

  const put = useCallback((files: FileChange[]) => {
    const { site: s, status: now } = latest.current;
    const fresh = files.filter((f) => f.remove || f.base64 === undefined || !sent.current.has(f.path));
    if (!s || now?.phase !== 'ready' || fresh.length === 0) {
      return;
    }
    flight.current = flight.current.catch(() => {}).then(async () => {
      await workspacePost(s, 'files', { files: fresh.map((f): Sent => (f.remove ? { path: f.path, content: null } : { path: f.path, content: f.content, base64: f.base64 })) });
      for (const f of fresh) {
        if (f.remove) {
          sent.current.delete(f.path);
        } else if (f.content !== undefined && isWritablePath(f.path) && !isMedia(f.path)) {
          sent.current.set(f.path, f.content);
        }
      }
    });
    flight.current.catch((e: Error) => setError(e.message));
  }, []);

  const act = async (action: string, body: object = {}) => {
    setError('');
    try {
      await workspacePost(site!, action, body);
      await refresh();
    } catch (e) {
      setError((e as ApiError).message);
    }
  };
  const open = async () => {
    setOpening(true);
    await act('open', { root: site!.config.root, start: settings.start || site!.config.startCommand || '', prepare: settings.prepare, variables: settings.variables, mounts: site!.mounts.map((m) => m.path) });
    setOpening(false);
  };

  const run = async (script: Script, targets: Target[], answers: string[], onProgress?: (id: string, finished: number) => void): Promise<JobResult> => {
    await flush();
    const { id } = await workspacePost<{ id: string }>(site!, 'script', { ...scriptFor(script, site!.local?.platform), targets, answers });
    for (;;) {
      await wait(400);
      const job = await workspaceGet<JobResult>(site!, 'job', { id });
      onProgress?.(id, job.finished ?? 0);
      if (job.done) {
        if (job.error) {
          throw new Error(job.error);
        }
        return job;
      }
    }
  };

  const state = busy ? 'busy' : status?.phase === 'failed' || status?.server.state === 'failed' ? 'failed' : status?.server.state === 'running' ? 'running' : 'off';
  return {
    available, status, lines, error, state, ready, settings, open, run,
    saveSettings: (s) => {
      setSettings(s);
      store(`run:${name}`, s);
    },
    restart: () => act('restart'),
    stop: () => act('stop'),
    cancel: async (id, now) => void (await workspacePost(site!, 'cancel', { id, now })),
    undo: async (id, paths) => void (await workspacePost(site!, 'undo', { id, paths })),
    put,
  };
}
