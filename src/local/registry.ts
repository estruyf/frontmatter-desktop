// The folders this person opened before, kept in the app's own data folder.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Project } from './project';

interface Saved {
  id: string;
  name: string;
  folder: string;
  openedAt: string;
  /** The person said the site's own code may run. */
  trusted?: boolean;
}

export class Registry {
  private projects = new Map<string, Project>();
  private saved: Saved[] | null = null;

  constructor(private readonly dataDir: string) {}

  private get file() {
    return join(this.dataDir, 'projects.json');
  }

  async list(): Promise<Array<Saved & { missing: boolean }>> {
    if (!this.saved) {
      try {
        const found: unknown = JSON.parse(await readFile(this.file, 'utf8'));
        this.saved = Array.isArray(found) ? found.filter((p) => p && typeof p.id === 'string' && typeof p.folder === 'string') : [];
      } catch {
        this.saved = [];
      }
    }
    return this.saved.map((p) => ({ ...p, missing: !existsSync(p.folder) })).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  }

  private async write() {
    await mkdir(this.dataDir, { recursive: true });
    await writeFile(this.file, `${JSON.stringify(this.saved, null, 2)}\n`);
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
    const entry = { id, name: basename(real), folder: real, openedAt: new Date().toISOString(), trusted: this.saved!.find((p) => p.id === id)?.trusted };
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
