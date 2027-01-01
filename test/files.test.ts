import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isReadablePath } from '../src/core/paths';
import { findFiles, foldersOf, rowsOf, treeOf } from '../src/core/tree';
import { Project } from '../src/local/project';

describe('the tree of files', () => {
  const paths = ['readme.md', 'src/b10.ts', 'src/b2.ts', 'src/ui/App.tsx', '.github/release.yml', 'src/ui.md'];
  it('has folders first, and only what is in the open ones', () => {
    const tree = treeOf(paths);
    expect(rowsOf(tree, new Set()).map((r) => r.path)).toEqual(['.github', 'src', 'readme.md']);
    expect(rowsOf(tree, new Set(['src'])).map((r) => [r.path, r.level])).toEqual([['.github', 1], ['src', 1], ['src/ui', 2], ['src/b2.ts', 2], ['src/b10.ts', 2], ['src/ui.md', 2], ['readme.md', 1]]);
    // A folder that is open in a closed one is not in sight.
    expect(rowsOf(tree, new Set(['src/ui']))).toHaveLength(3);
  });
  it('finds a file by parts of its path, its name first', () => {
    expect(findFiles(paths, 'UI')).toEqual(['src/ui.md', 'src/ui/App.tsx']);
    expect(findFiles(paths, 'src app')).toEqual(['src/ui/App.tsx']);
    expect(foldersOf('a/b/c.md')).toEqual(['a', 'a/b']);
  });
  it('knows which paths may be read', () => {
    expect(['.gitignore', '.github/workflows/a.yml', 'src/a.ts'].every(isReadablePath)).toBe(true);
    expect(['', '.git/config', 'content/.GIT/config', 'node_modules/a/b.js', '../a', '/etc/passwd', 'a\\b'].some(isReadablePath)).toBe(false);
  });
});

describe('looking at a file', () => {
  const base = mkdtempSync(join(tmpdir(), 'fm-files-'));
  const root = join(base, 'site');
  const write = (path: string, text: string | Buffer) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
  afterAll(() => rmSync(base, { recursive: true, force: true }));
  write('.gitignore', '.env\n');
  write('.env', 'KEY=secret');
  write('src/a.ts', 'const a = 1;\n');
  write('font.woff2', Buffer.from([1, 0, 2]));
  write('big.txt', 'x'.repeat(2_000_001));
  writeFileSync(join(base, 'outside.txt'), 'outside');
  symlinkSync(join(base, 'outside.txt'), join(root, 'link.txt'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  const project = new Project('x', 'x', root);

  it('lists what Git does not ignore', async () => {
    expect((await project.files()).map((f) => f.path).sort()).toEqual(['.gitignore', 'big.txt', 'font.woff2', 'src/a.ts']);
  });
  it('reads a text, and says when it is not one', async () => {
    expect(await project.content('src/a.ts')).toEqual({ kind: 'text', text: 'const a = 1;\n' });
    expect(await project.content('font.woff2')).toEqual({ kind: 'binary' });
    expect(await project.content('big.txt')).toEqual({ kind: 'large' });
    // One that was added after the list was made.
    write('new.txt', 'new');
    expect(await project.content('new.txt')).toEqual({ kind: 'text', text: 'new' });
  });
  it('reads nothing that is not in the list', async () => {
    for (const path of ['.env', '.git/config', 'link.txt', '../outside.txt', join(base, 'outside.txt'), 'src', '']) {
      expect(await project.content(path), path).toBeNull();
    }
  });
});
