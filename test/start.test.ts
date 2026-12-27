import { describe, expect, it } from 'vitest';
import { buildConfig } from '../src/core/config';
import { isScriptPath } from '../src/core/paths';
import { folderName, starter } from '../src/core/starter';
import { cloneAddress } from '../src/local/start';

describe('a new site', () => {
  it('has settings that fit its own pages', () => {
    for (const kind of ['blog', 'empty'] as const) {
      const files = starter(kind, 'My "own" site', 'my-own-site', new Date('2026-12-27T10:00:00Z'));
      const config = buildConfig('frontmatter.json', files);
      const page = Object.keys(files).find((p) => p.endsWith('.md'))!;
      expect(page.startsWith(`${config.folders[0].path}/`)).toBe(true);
      expect(config.contentTypes[0].fields.map((f) => f.name)).toEqual(['title', 'description', 'date', 'cover', 'tags', 'draft']);
    }
  });
  it('gets a folder name that is safe', () => {
    expect(folderName('Élise bakes & writes!')).toBe('elise-bakes-writes');
    expect(folderName('../..')).toBe('my-site');
    expect(folderName('日本')).toBe('my-site');
  });
});

it('knows the address of a repository', () => {
  expect(cloneAddress('you/site')).toEqual({ url: 'https://github.com/you/site', name: 'site' });
  expect(cloneAddress('https://github.com/you/site/tree/main/docs')).toEqual({ url: 'https://github.com/you/site', name: 'site' });
  expect(cloneAddress('git@github.com:you/site.git')).toEqual({ url: 'git@github.com:you/site.git', name: 'site' });
  for (const bad of ['', 'site', '--upload-pack=x', 'ext::sh -c id', '../other', 'https://x.example/..', 'ssh://-oProxyCommand=x/y']) {
    expect(cloneAddress(bad), bad).toBeNull();
  }
});

it('only takes scripts that nothing else runs by itself', () => {
  expect(isScriptPath('scripts/resize.mjs')).toBe(true);
  for (const bad of ['../x.mjs', '.git/hooks/pre-commit.sh', '.github/x.js', '.husky/x.sh', 'node_modules/a/x.js', 'package.json', 'scripts/x']) {
    expect(isScriptPath(bad), bad).toBe(false);
  }
});
