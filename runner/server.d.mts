// The parts of the runner the app uses.

import type { IncomingMessage, Server, ServerResponse } from 'node:http';

export interface RunSpec {
  root?: string;
  env?: Record<string, string>;
  start?: string;
  prepare?: string;
  install?: string;
}

export class Workspace {
  constructor(dir: string);
  dir: string;
  phase: string;
  error: string | null;
  log(source: string, text: string): void;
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

/** Why a command could not start, when its program is not on this computer; else ''. */
export function notHere(command: string, code: number | null, path?: string): string;
