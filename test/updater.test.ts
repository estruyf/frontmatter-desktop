import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanNotes } from '../desktop/releaseNotes';
import { type AutoUpdater, CHECK_EVERY, FIRST_CHECK, Updater, type UpdaterOptions, whyDisabled } from '../desktop/updater';
import { updateMessage } from '../src/core/updates';

let dir: string;
beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), 'fm-updater-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

/** An updater on releases that are made up: `version` is the newest. */
function make(version = '0.2.0', options: Partial<UpdaterOptions> = {}) {
  let progress = (_: { percent: number }) => {};
  const auto = {
    channel: null as string | null, allowDowngrade: true, allowPrerelease: false,
    setFeedURL: vi.fn(), quitAndInstall: vi.fn(),
    on: (_: string, f: typeof progress) => (progress = f),
    checkForUpdates: vi.fn(async (): Promise<unknown> => ({ updateInfo: { version, releaseNotes: '<h3>Added</h3><ul><li>Tables</li></ul>' }, isUpdateAvailable: version !== '0.1.0' })),
    downloadUpdate: vi.fn(async (): Promise<unknown> => (progress({ percent: 49.6 }), [])),
  };
  const seen: string[] = [];
  const failed = vi.fn();
  const updater = new Updater({
    version: '0.1.0', channel: 'stable', auto: true, disabledReason: null, marker: join(dir, 'update.json'), log: () => {},
    onState: (s) => seen.push(s.percent ? `${s.status} ${s.percent}` : s.status),
    beforeInstall: async () => true, installFailed: failed, load: async () => auto as unknown as AutoUpdater, ...options,
  });
  return { auto, updater, seen, failed };
}

describe('updater', () => {
  it('finds, downloads and installs, each only when asked', async () => {
    const { auto, updater, seen } = make();
    await updater.check();
    expect(updater.state).toMatchObject({ status: 'available', availableVersion: '0.2.0', notes: 'Added\n\n- Tables' });
    expect(auto.downloadUpdate).not.toHaveBeenCalled();
    expect(auto).toMatchObject({ autoDownload: false, allowDowngrade: false, allowPrerelease: false, channel: 'latest' });
    await updater.download();
    expect(seen).toContain('downloading 50');
    expect(updater.state).toMatchObject({ status: 'downloaded', downloadedVersion: '0.2.0' });
    expect(auto.quitAndInstall).not.toHaveBeenCalled();
    await updater.install();
    expect(auto.quitAndInstall).toHaveBeenCalledOnce();
    // The new version tells it once.
    const after = make('0.2.0', { version: '0.2.0' }).updater;
    expect(after.state.updatedTo).toBe('0.2.0');
    expect(updateMessage(after.state)?.title).toBe('Updated to Front Matter 0.2.0');
    after.run('dismiss');
    expect(updateMessage(after.state)).toBeNull();
    expect(make('0.2.0', { version: '0.2.0' }).updater.state.updatedTo).toBeNull();
    updater.stop();
  });

  it('stays when someone does not want to close the window', async () => {
    const { auto, updater, failed } = make('0.2.0', { beforeInstall: async () => false });
    await updater.check();
    await updater.download();
    await updater.install();
    expect(updater.state.status).toBe('downloaded');
    expect(auto.quitAndInstall).not.toHaveBeenCalled();
    expect(existsSync(join(dir, 'update.json'))).toBe(false);
    expect(failed).not.toHaveBeenCalled();
  });

  it('goes on when the app does not restart, and can try again', async () => {
    const { auto, updater, failed } = make();
    await updater.check();
    await updater.download();
    await updater.install();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(updater.state).toMatchObject({ status: 'error', canRetry: true, downloadedVersion: '0.2.0' });
    expect(failed).toHaveBeenCalledOnce();
    expect(existsSync(join(dir, 'update.json'))).toBe(false);
    updater.run('retry');
    await vi.advanceTimersByTimeAsync(0);
    expect(auto.quitAndInstall).toHaveBeenCalledTimes(2);
    updater.stop();
  });

  it('says so when the old version starts again after an install', () => {
    writeFileSync(join(dir, 'update.json'), JSON.stringify({ version: '0.2.0', at: Date.now() }));
    expect(make().updater.state).toMatchObject({ status: 'error', canRetry: true, error: 'Version 0.2.0 was not installed. Try again.' });
    writeFileSync(join(dir, 'update.json'), JSON.stringify({ version: '0.2.0', at: Date.now() - 60 * 60_000 }));
    expect(make().updater.state.status).toBe('idle');
    writeFileSync(join(dir, 'update.json'), 'null');
    expect(make().updater.state.status).toBe('idle');
  });

  it('looks by itself after a while, and not when that is off', async () => {
    const { auto, updater } = make('0.1.0');
    updater.start();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK);
    expect(updater.state.status).toBe('up-to-date');
    await vi.advanceTimersByTimeAsync(CHECK_EVERY);
    expect(auto.checkForUpdates).toHaveBeenCalledTimes(2);
    updater.choose({ auto: false, channel: 'stable' });
    await vi.advanceTimersByTimeAsync(CHECK_EVERY * 3);
    expect(auto.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('gives test versions only to who asked for them', async () => {
    const { auto, updater } = make('0.2.0-beta.1');
    await updater.check();
    expect(updater.state.status).toBe('up-to-date');
    updater.choose({ auto: true, channel: 'beta' });
    await vi.advanceTimersByTimeAsync(0);
    expect(auto).toMatchObject({ channel: 'beta', allowPrerelease: true, allowDowngrade: false });
    expect(updater.state).toMatchObject({ status: 'available', availableVersion: '0.2.0-beta.1' });
    // Chosen during a download: used when that ends, and what was downloaded is not for this channel.
    let done = (_: unknown) => {};
    auto.downloadUpdate.mockImplementationOnce(() => new Promise((ok) => (done = ok)));
    const downloading = updater.download();
    updater.choose({ auto: true, channel: 'stable' });
    expect(updater.state).toMatchObject({ status: 'downloading', channel: 'beta' });
    await vi.advanceTimersByTimeAsync(0);
    done([]);
    await downloading;
    await vi.advanceTimersByTimeAsync(0);
    expect(updater.state).toMatchObject({ status: 'up-to-date', channel: 'stable', downloadedVersion: null });
    updater.stop();
  });

  it('ends a download that hangs, and does not offer to repeat what can not work', async () => {
    const { auto, updater } = make();
    await updater.check();
    auto.downloadUpdate.mockImplementationOnce(() => new Promise(() => {}));
    void updater.download();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(updater.state).toMatchObject({ status: 'error', error: 'The download stopped.', canRetry: true });
    auto.downloadUpdate.mockRejectedValueOnce(new Error('Could not get code signature for running application\n<xml>'));
    await updater.download();
    expect(updater.state).toMatchObject({ status: 'error', error: 'Could not get code signature for running application', canRetry: false });
    updater.stop();
  });

  it('knows when an app can not update itself', async () => {
    const usual = { off: false, feed: false, packaged: true, hasFeed: true };
    expect(whyDisabled(usual)).toBeNull();
    expect(whyDisabled({ ...usual, packaged: false })).toMatch(/development/);
    expect(whyDisabled({ ...usual, hasFeed: false })).toMatch(/your own computer/);
    expect(whyDisabled({ ...usual, packaged: false, feed: true })).toBeNull();
    expect(whyDisabled({ ...usual, off: true, feed: true })).toMatch(/FM_DISABLE_UPDATES/);
    const { auto, updater } = make('0.2.0', { disabledReason: 'No.' });
    updater.start();
    updater.choose({ auto: true, channel: 'beta' });
    await updater.check();
    expect(updater.state).toMatchObject({ status: 'disabled', channel: 'beta' });
    expect(auto.checkForUpdates).not.toHaveBeenCalled();
  });
});

describe('release notes', () => {
  it('are plain text, from HTML and from Markdown', () => {
    expect(cleanNotes('<h2>New</h2>\n<ul>\n<li><strong>A &amp; B</strong> &#x2014; c</li>\n<li>d</li>\n</ul><script>x()</script>')).toBe('New\n\n- A & B — c\n\n- d');
    expect(cleanNotes('## New\n\n* **A** in [the docs](https://x.y)')).toBe('New\n\n- A in the docs');
    expect(cleanNotes(null)).toBeNull();
    expect(cleanNotes('  ')).toBeNull();
    expect(cleanNotes('line\n'.repeat(2000))!.length).toBeLessThanOrEqual(3002);
  });
});
