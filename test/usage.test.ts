import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { countUsage, FIRST_COUNT } from '../desktop/usage';

const HOUR = 60 * 60_000;
let dir: string;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-30T10:00:00Z') });
  dir = mkdtempSync(join(tmpdir(), 'fm-usage-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

it('counts once a day, also after a restart, and sends only the version', async () => {
  const ask = vi.fn(async (_: string) => ({ ok: true }));
  const start = () => countUsage({ version: '0.2.0-beta.1', file: join(dir, 'counted'), wanted: () => true, ask });
  let stop = start();
  await vi.advanceTimersByTimeAsync(FIRST_COUNT - 1);
  expect(ask).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5 * HOUR);
  expect(ask.mock.calls).toEqual([['https://api.visitorbadge.io/api/combined?user=estruyf&repo=frontmatter-usage&countColor=%23263759&slug=desktop-0.2.0-beta.1']]);
  stop();
  stop = start();
  await vi.advanceTimersByTimeAsync(5 * HOUR);
  expect(ask).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(24 * HOUR);
  expect(ask).toHaveBeenCalledTimes(2);
  stop();
  await vi.advanceTimersByTimeAsync(48 * HOUR);
  expect(ask).toHaveBeenCalledTimes(2);
});

it('does nothing when it is off, and tries again after being offline', async () => {
  let on = false;
  const ask = vi.fn(async (_: string) => ({ ok: true }));
  const stop = countUsage({ version: '0.2.0-beta.1', file: join(dir, 'counted'), wanted: () => on, ask });
  await vi.advanceTimersByTimeAsync(3 * HOUR);
  expect(ask).not.toHaveBeenCalled();
  on = true;
  ask.mockRejectedValueOnce(new Error('offline'));
  await vi.advanceTimersByTimeAsync(3 * HOUR);
  expect(ask).toHaveBeenCalledTimes(2);
  stop();
});
