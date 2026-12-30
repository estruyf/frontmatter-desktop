import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { COUNTER, countUsage, FIRST_COUNT } from '../desktop/usage';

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

it('counts once a day, also after a restart, and sends nothing along', async () => {
  const ask = vi.fn(async (_: string) => ({ ok: true }));
  const start = () => countUsage({ file: join(dir, 'counted'), wanted: () => true, ask });
  let stop = start();
  await vi.advanceTimersByTimeAsync(FIRST_COUNT - 1);
  expect(ask).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5 * HOUR);
  expect(ask.mock.calls).toEqual([[COUNTER]]);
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
  const stop = countUsage({ file: join(dir, 'counted'), wanted: () => on, ask });
  await vi.advanceTimersByTimeAsync(3 * HOUR);
  expect(ask).not.toHaveBeenCalled();
  on = true;
  ask.mockRejectedValueOnce(new Error('offline'));
  await vi.advanceTimersByTimeAsync(3 * HOUR);
  expect(ask).toHaveBeenCalledTimes(2);
  stop();
});
