// The parts of the runner the desktop app uses directly.

import type { IncomingMessage, Server, ServerResponse } from 'node:http';

export interface RunSpec {
  version?: string;
  sources?: Array<{ path: string; url: string; name: string }>;
  root?: string;
  env?: Record<string, string>;
  start?: string;
  prepare?: string;
  install?: string;
}

export class Workspace {
  constructor(dir: string, options?: { onUse?: () => void; inPlace?: boolean });
  dir: string;
  phase: string;
  spec: RunSpec | null;
  jobs: Map<string, unknown>;
  preview: Server;
  previewPort: number | null;
  child: unknown;
  status(after?: number): Record<string, unknown> & { previewPort: number | null };
  queue<T>(task: () => T | Promise<T>): Promise<T>;
  open(spec: RunSpec): void;
  script(run: { command?: string; script: string; targets?: unknown[]; answers?: string[] }): { id: string };
  stopScript(id: string, now?: boolean): void;
  worthKeeping(before: Map<string, string | null>, targets: unknown[]): string[];
  undo(id: string, paths?: unknown): Promise<void>;
  startServer(): Promise<void>;
  stopServer(): Promise<void>;
  close(): Promise<void>;
  proxy(req: IncomingMessage, res: ServerResponse): void;
}

export function servePreview(ws: Workspace, host?: string, port?: number): Promise<Workspace>;
export function startRunner(options: { folder: string; key?: string; port?: number; previewPort?: number; host?: string; idle?: number }): Promise<{ url: string; close: () => Promise<void>; workspaces: Map<string, Workspace> }>;

/** Why a command could not start, when its program is not on this computer; else ''. */
export function notHere(command: string, code: number | null, path?: string): string;
