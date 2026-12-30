import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve('.github/scripts/release-notes.sh');
const CHANGELOG = `# Changelog

About this file.

## [Unreleased]

- Next

## [0.2.0] - 2026-01-04

- Last

## [0.2.0-beta.10] - 2026-01-03

- Ten
  - More

## [0.2.0-beta.1] - 2026-01-02

- One

## [0.1.0] - 2026-01-01

First.

- Start
`;

describe('the notes of a release, from the changelog', () => {
  let folder: string;
  beforeAll(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'fm-notes-'));
    writeFileSync(path.join(folder, 'CHANGELOG.md'), CHANGELOG);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const notes = (version: string) => execFileSync('bash', [SCRIPT, version], { cwd: folder, encoding: 'utf8' }).trim();

  it('has the test versions in those of the release', () => {
    expect(notes('0.2.0')).toBe('- Last\n- Ten\n  - More\n- One');
  });

  it('has only what is new in those of a test version', () => {
    expect(notes('0.2.0-beta.1')).toBe('- One');
    expect(notes('0.2.0-beta.10')).toBe('- Ten\n  - More');
  });

  it('takes Unreleased for a test version without a part, and nothing for a release without one', () => {
    expect(notes('0.3.0-beta.1')).toBe('- Next');
    expect(notes('0.3.0')).toBe('');
  });

  it('keeps a paragraph apart from the list after it', () => {
    expect(notes('0.1.0')).toBe('First.\n\n- Start');
  });
});
