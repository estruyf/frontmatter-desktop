// The running site, as the screens see it.

import { useCallback, useEffect, useRef, useState } from 'react';
import { scriptFor } from '../core/config';
import type { Script, Site } from '../core/types';
import { ApiError, workspaceGet, workspacePost } from './api';
import { store, stored } from './site';

export interface Line {
  n: number;
  source: string;
  text: string;
}
export interface Status {
  phase: 'installing' | 'ready' | 'failed';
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
  /** Kept as the server gave them, and handed back to it when the site starts. */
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
  /** What was printed for each page or file. */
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
  /** Let a run stop after the page or file it is at. */
  cancel: (id: string, now?: boolean) => Promise<void>;
  /** Put back these files as they were before a script ran. */
  undo: (id: string, paths: string[]) => Promise<void>;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useWorkspace(site: Site | null): Workspace {
  const [status, setStatus] = useState<Status | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const name = site ? `${site.owner}/${site.repo}` : '';
  const [settings, setSettings] = useState<RunSettings>({ start: '', prepare: '' });
  const last = useRef(0);
  const latest = useRef(site);
  useEffect(() => {
    latest.current = site;
  });
  const available = !!site?.runner;

  const refresh = useCallback(async () => {
    const s = latest.current;
    if (!s?.runner) {
      return;
    }
    const next = await workspaceGet<Status>(s, 'status', { after: String(last.current) });
    if (latest.current?.repo !== s.repo || latest.current.owner !== s.owner) {
      return;
    }
    // An app that was opened again counts from the start.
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

  const busy = opening || status?.phase === 'installing' || status?.server.state === 'starting';
  const alive = !!status;
  useEffect(() => {
    if (!available || (!alive && !busy)) {
      return;
    }
    let current = true;
    void (async () => {
      while (current) {
        await wait(busy ? 700 : 4000);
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
    const { id } = await workspacePost<{ id: string }>(site!, 'script', { ...scriptFor(script, site!.local.platform), targets, answers });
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
  };
}
