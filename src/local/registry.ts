// The folders this person opened before, kept in the app's own data folder.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Project } from './project';

interface Saved {
  id: string;
  name: string;
  folder: string;
  openedAt: string;
  /** The person said the site's own code may run. */
  trusted?: boolean;
  /** Opened when the app starts, instead of the first screen. */
  first?: boolean;
}

export class Registry {
  private projects = new Map<string, Project>();
  private saved: Saved[] | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly dataDir: string) {}

  private get file() {
    return join(this.dataDir, 'projects.json');
  }

  async list(): Promise<Array<Saved & { missing: boolean }>> {
    if (!this.saved) {
      const text = await readFile(this.file, 'utf8').catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') {
          return '[]';
        }
        throw e;
      });
      let found: unknown = null;
      try {
        found = JSON.parse(text);
      } catch {
        // Damaged. Kept next to the new one, as it is the only list of these folders.
      }
      if (!Array.isArray(found)) {
        await rename(this.file, `${this.file}.damaged`).catch(() => {});
      }
      this.saved ??= Array.isArray(found) ? found.filter((p) => p && typeof p.id === 'string' && typeof p.folder === 'string' && typeof p.openedAt === 'string') : [];
    }
    return this.saved.map((p) => ({ ...p, missing: !existsSync(p.folder) })).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  }

  /** One at a time, and never half a file. */
  private write(): Promise<void> {
    const next = async () => {
      await mkdir(this.dataDir, { recursive: true });
      await writeFile(`${this.file}.tmp`, `${JSON.stringify(this.saved, null, 2)}\n`);
      await rename(`${this.file}.tmp`, this.file);
    };
    const done = this.writing.then(next, next);
    this.writing = done;
    // Whoever asked hears about a failure; the next one starts fresh.
    void done.catch(() => {});
    return done;
  }

  /** Add a folder, or move it to the top when it was opened before. */
  async add(folder: string): Promise<Saved> {
    const info = await stat(folder).catch(() => null);
    if (!info?.isDirectory()) {
      throw new Error('This folder does not exist.');
    }
    const real = await realpath(folder);
    await this.list();
    // A name that is safe in an address, and the same for the same folder every time.
    const slug = basename(real).toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || 'site';
    const id = `${slug}-${createHash('sha1').update(real).digest('hex').slice(0, 8)}`;
    const before = this.saved!.find((p) => p.id === id);
    const entry = { id, name: basename(real), folder: real, openedAt: new Date().toISOString(), trusted: before?.trusted, first: before?.first };
    this.saved = [entry, ...this.saved!.filter((p) => p.id !== id)];
    await this.write();
    return entry;
  }

  async trust(id: string, trusted: boolean) {
    await this.list();
    this.saved = this.saved!.map((p) => (p.id === id ? { ...p, trusted } : p));
    const open = this.projects.get(id);
    if (open) {
      open.trusted = trusted;
    }
    await this.write();
  }

  /** The site to begin with; null for the first screen. One whose folder is gone does not count. */
  async startsWith(): Promise<string | null> {
    return (await this.list()).find((p) => p.first && !p.missing)?.id ?? null;
  }

  async startWith(id: string | null) {
    await this.list();
    this.saved = this.saved!.map(({ first: _, ...p }) => (p.id === id ? { ...p, first: true } : p));
    await this.write();
  }

  async forget(id: string) {
    await this.list();
    this.saved = this.saved!.filter((p) => p.id !== id);
    this.projects.delete(id);
    await this.write();
  }

  async get(id: string): Promise<Project | null> {
    const known = this.projects.get(id);
    if (known) {
      return known;
    }
    const found = (await this.list()).find((p) => p.id === id && !p.missing);
    if (!found) {
      return null;
    }
    const project = new Project(found.id, found.name, found.folder, !!found.trusted);
    this.projects.set(id, project);
    return project;
  }
}
