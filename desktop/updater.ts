// Looks for a new version of the app on its releases page, downloads it when asked, and
// installs it with a restart. Works as the updater of Seshboard. The window shows it: see
// `src/core/updates.ts` for what it knows. How versions get there is in RELEASING.md.

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { channelOf, isBusy, type UpdateChannel, type UpdateCommand, type UpdateState } from '../src/core/updates';
import { cleanNotes } from './releaseNotes';

/** Not at once, so it is never in the way of starting. */
export const FIRST_CHECK = 15_000;
export const CHECK_EVERY = 4 * 60 * 60_000;
// So that something that hangs ends as an error, and not as a message that stays forever.
const CHECK_LIMIT = 60_000;
const STALL_LIMIT = 120_000;
const INSTALL_LIMIT = 30_000;
/** What the last install wrote only says something about a start soon after it. */
const MARKER_AGE = 15 * 60_000;

/** What is used of electron-updater. */
export interface AutoUpdater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  channel: string | null;
  forceDevUpdateConfig: boolean;
  logger: unknown;
  setFeedURL(options: { provider: 'generic'; url: string }): void;
  checkForUpdates(): Promise<{ updateInfo: { version: string; releaseNotes?: unknown }; isUpdateAvailable?: boolean } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
}

export interface UpdaterOptions {
  version: string;
  channel: UpdateChannel;
  /** Look by itself. Asking for it works either way. */
  auto: boolean;
  /** This app can't update itself, and why. Nothing is loaded then. */
  disabledReason: string | null;
  /** Written before restarting, and read after it. */
  marker: string;
  /** A server on this computer instead of the releases page, to try updating. */
  feed?: string;
  onState: (state: UpdateState) => void;
  /** Close the window, with everything saved. False when someone wants to stay. */
  beforeInstall: () => Promise<boolean>;
  /** The app did not restart, so it goes on as this version. */
  installFailed: () => void;
  log: (message: string) => void;
  /** For tests. */
  load?: () => Promise<AutoUpdater>;
}

/** Why this app can't update itself, or null when it can. */
export function whyDisabled({ off, feed, packaged, hasFeed }: { off: boolean; feed: boolean; packaged: boolean; hasFeed: boolean }): string | null {
  if (off) {
    return 'Updates are turned off by FM_DISABLE_UPDATES.';
  }
  if (feed) {
    return null;
  }
  if (!packaged) {
    return 'This is a development version, which does not update itself.';
  }
  return hasFeed ? null : 'This app was made on your own computer, so it does not update itself.';
}

function readMarker(file: string, version: string): { updatedTo: string | null; error: string | null } {
  const nothing = { updatedTo: null, error: null };
  let marker: { version?: unknown; at?: unknown };
  try {
    marker = JSON.parse(readFileSync(file, 'utf8'));
    rmSync(file, { force: true });
  } catch {
    return nothing;
  }
  if (typeof marker?.version !== 'string' || typeof marker.at !== 'number' || Date.now() - marker.at > MARKER_AGE) {
    return nothing;
  }
  return marker.version === version ? { updatedTo: version, error: null } : { updatedTo: null, error: `Version ${marker.version} was not installed. Try again.` };
}

const within = <T>(promise: Promise<T>, ms: number, message: string) =>
  new Promise<T>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(message)), ms);
    promise.then(done, fail).finally(() => clearTimeout(timer));
  });

/** Trying again helps when the connection was the problem, and not when the release itself is wrong. */
const worthRetrying = (e: Error & { code?: string }) => !/ERR_UPDATER_(INVALID|CHANNEL_FILE_NOT_FOUND|NO_PUBLISHED)/.test(e.code ?? '') && !/signature|not signed/i.test(e.message);
/** Without the answer of the server, which is added to some of them. */
const firstLine = (e: Error) => (e.message.split('\n')[0] || 'unknown error').slice(0, 300);

async function electronUpdater(): Promise<AutoUpdater> {
  // Only read when it is needed: it takes time that starting does not have.
  const module = (await import('electron-updater')) as unknown as { autoUpdater?: AutoUpdater; default?: { autoUpdater: AutoUpdater } };
  const updater = module.autoUpdater ?? module.default?.autoUpdater;
  if (!updater) {
    throw new Error('The updater could not be started.');
  }
  return updater;
}

export class Updater {
  state: UpdateState;
  private auto: boolean;
  private loading?: Promise<AutoUpdater>;
  private timer?: ReturnType<typeof setTimeout>;
  private restart?: ReturnType<typeof setTimeout>;
  private progressed?: () => void;
  /** Chosen while something was going on. It is used when that ends, so a result is never taken for the other channel. */
  private wanted: UpdateChannel | null = null;

  constructor(private readonly options: UpdaterOptions) {
    const { disabledReason, version, channel } = options;
    const last = disabledReason ? { updatedTo: null, error: null } : readMarker(options.marker, version);
    this.auto = options.auto;
    this.state = {
      status: disabledReason ? 'disabled' : last.error ? 'error' : 'idle', currentVersion: version, availableVersion: null, downloadedVersion: null, percent: null, notes: null,
      error: last.error, canRetry: !!last.error, disabledReason, channel, checkedAt: null, updatedTo: last.updatedTo,
    };
  }

  start() {
    this.plan(FIRST_CHECK);
  }

  /** The app is closing. */
  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.restart);
  }

  /** The choices someone made in the preferences. */
  choose({ auto, channel }: { auto: boolean; channel: UpdateChannel }) {
    if (auto !== this.auto) {
      this.auto = auto;
      this.plan(FIRST_CHECK);
    }
    if (isBusy(this.state)) {
      this.wanted = channel === this.state.channel ? null : channel;
    } else if (channel !== this.state.channel) {
      this.wanted = null;
      // What was found may not be on the other channel.
      this.set({ channel, availableVersion: null, downloadedVersion: null, percent: null, notes: null, error: null, canRetry: false, ...(this.state.status !== 'disabled' && { status: 'idle' }) });
      void this.check();
    }
  }

  run(command: UpdateCommand) {
    const { downloadedVersion, availableVersion } = this.state;
    const next = command !== 'retry' ? command : downloadedVersion ? 'install' : availableVersion ? 'download' : 'check';
    if (next === 'dismiss') {
      this.set({ updatedTo: null });
    } else {
      void this[next]();
    }
  }

  async check() {
    if (this.state.status === 'disabled') {
      return;
    }
    if (isBusy(this.state)) {
      return this.plan(CHECK_EVERY);
    }
    this.set({ status: 'checking', error: null, canRetry: false });
    try {
      const found = await within((await this.load()).checkForUpdates(), CHECK_LIMIT, 'Looking for a new version took too long.');
      const version = found?.updateInfo.version;
      const nothing = !version || found?.isUpdateAvailable === false || version === this.options.version || (this.state.channel === 'stable' && channelOf(version) === 'beta');
      const checkedAt = Date.now();
      if (nothing ? this.state.downloadedVersion : version === this.state.downloadedVersion) {
        this.set({ status: 'downloaded', checkedAt });
      } else if (nothing) {
        this.set({ status: 'up-to-date', availableVersion: null, notes: null, checkedAt });
      } else {
        this.set({ status: 'available', availableVersion: version, downloadedVersion: null, percent: null, notes: cleanNotes(found!.updateInfo.releaseNotes), checkedAt });
      }
    } catch (e) {
      this.fail(e as Error);
      this.set({ checkedAt: Date.now() });
    } finally {
      this.plan(CHECK_EVERY);
      this.useWanted();
    }
  }

  async download() {
    const version = this.state.availableVersion;
    if (!version || this.state.downloadedVersion || isBusy(this.state)) {
      return;
    }
    this.set({ status: 'downloading', percent: 0, error: null, canRetry: false });
    let stalled: ReturnType<typeof setTimeout> | undefined;
    try {
      const updater = await this.load();
      await new Promise<void>((done, fail) => {
        this.progressed = () => {
          clearTimeout(stalled);
          stalled = setTimeout(() => fail(new Error('The download stopped.')), STALL_LIMIT);
        };
        this.progressed();
        updater.downloadUpdate().then(() => done(), fail);
      });
      this.set({ status: 'downloaded', downloadedVersion: version, percent: 100 });
    } catch (e) {
      this.fail(e as Error);
    } finally {
      clearTimeout(stalled);
      this.progressed = undefined;
      this.useWanted();
    }
  }

  async install() {
    const version = this.state.downloadedVersion;
    if (!version || isBusy(this.state)) {
      return;
    }
    this.set({ status: 'installing', error: null, canRetry: false });
    try {
      const updater = await this.load();
      if (!(await this.options.beforeInstall())) {
        this.set({ status: 'downloaded' });
        return this.useWanted();
      }
      writeFileSync(this.options.marker, JSON.stringify({ version, at: Date.now() }));
      updater.quitAndInstall();
      this.restart = setTimeout(() => this.notInstalled(new Error('The app did not restart to install it.')), INSTALL_LIMIT);
    } catch (e) {
      this.notInstalled(e as Error);
    }
  }

  private notInstalled(e: Error) {
    rmSync(this.options.marker, { force: true });
    this.fail(e);
    this.set({ canRetry: true });
    this.options.installFailed();
    this.useWanted();
  }

  private fail(e: Error) {
    this.options.log(e.message);
    this.set({ status: 'error', error: firstLine(e), canRetry: worthRetrying(e), percent: null });
  }

  private useWanted() {
    if (this.wanted) {
      this.choose({ auto: this.auto, channel: this.wanted });
    }
  }

  private set(change: Partial<UpdateState>) {
    this.state = { ...this.state, ...change };
    this.options.onState(this.state);
  }

  private plan(delay: number) {
    clearTimeout(this.timer);
    if (this.auto && this.state.status !== 'disabled') {
      this.timer = setTimeout(() => void this.check(), delay);
      this.timer.unref?.();
    }
  }

  private async load(): Promise<AutoUpdater> {
    this.loading ??= (this.options.load ?? electronUpdater)().then((updater) => {
      const log = (m: unknown) => this.options.log(String(m));
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = true;
      updater.logger = { info: () => {}, debug: () => {}, warn: log, error: log };
      if (this.options.feed) {
        updater.forceDevUpdateConfig = true;
        updater.setFeedURL({ provider: 'generic', url: this.options.feed });
      }
      updater.on('download-progress', ({ percent }) => {
        this.progressed?.();
        if (this.state.status === 'downloading') {
          this.set({ percent: Math.max(0, Math.min(100, Math.round(percent))) });
        }
      });
      return updater;
    });
    try {
      const updater = await this.loading;
      const beta = this.state.channel === 'beta';
      // Setting the channel also allows going back to an older version, so that comes after it.
      updater.channel = beta ? 'beta' : 'latest';
      updater.allowPrerelease = beta;
      updater.allowDowngrade = false;
      return updater;
    } catch (e) {
      this.loading = undefined;
      throw e;
    }
  }
}
