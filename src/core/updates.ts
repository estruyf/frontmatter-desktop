// Updating the app itself: what the window shows and asks. The work is done in `desktop/updater.ts`.

/** `beta` also gets the test versions; `stable` only what was released. */
export const CHANNELS = ['stable', 'beta'] as const;
export type UpdateChannel = (typeof CHANNELS)[number];
export const COMMANDS = ['check', 'download', 'install', 'retry', 'dismiss'] as const;
export type UpdateCommand = (typeof COMMANDS)[number];

export interface UpdateState {
  status: 'disabled' | 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';
  currentVersion: string;
  availableVersion: string | null;
  /** Downloaded, and installed at the next restart. */
  downloadedVersion: string | null;
  /** 0 to 100, while downloading. */
  percent: number | null;
  /** Of the version that was found, as plain text. */
  notes: string | null;
  error: string | null;
  canRetry: boolean;
  /** Why this app can not update itself. */
  disabledReason: string | null;
  channel: UpdateChannel;
  checkedAt: number | null;
  /** Set the first time the app runs after an update, until someone has seen it. */
  updatedTo: string | null;
}

export const releaseUrl = (version: string) => `https://github.com/estruyf/frontmatter-desktop/releases/tag/v${version}`;

/** `1.2.3-beta.1` is a test version; anything else is stable. */
export const channelOf = (version: string): UpdateChannel => (/-beta\./.test(version) ? 'beta' : 'stable');

/** Another check, download or install has to wait. */
export const isBusy = (state: UpdateState) => state.status === 'checking' || state.status === 'downloading' || state.status === 'installing';

export interface UpdateMessage {
  /** Another one for every step and version, so that closing one does not hide the next. */
  key: string;
  title: string;
  text?: string;
  bad?: boolean;
  percent?: number;
  action?: { label: string; run: UpdateCommand };
  notes?: string | null;
  /** The version whose notes are on the web. */
  released?: string;
  /** Closing it is told to the app, and not only for now. */
  seen?: boolean;
}

/** What to say in the corner of the window. A check that failed, for example offline, is only told in the preferences. */
export function updateMessage(state: UpdateState | null): UpdateMessage | null {
  if (!state) {
    return null;
  }
  const { availableVersion, downloadedVersion, notes } = state;
  const version = downloadedVersion ?? availableVersion;
  switch (state.status) {
    case 'available':
      return { key: `available ${version}`, title: `Front Matter ${version} is available`, text: 'Download it now, and restart when it suits you.', action: { label: 'Download', run: 'download' }, notes };
    case 'downloading':
      return { key: `downloading ${version}`, title: `Downloading Front Matter ${version}…`, percent: state.percent ?? 0 };
    case 'downloaded':
      return { key: `downloaded ${version}`, title: `Front Matter ${version} is ready`, text: 'Restart the app to install it.', action: { label: 'Restart to update', run: 'install' }, notes };
    case 'installing':
      return { key: 'installing', title: 'Restarting to update…' };
    case 'error':
      if (version) {
        return { key: `error ${version}`, title: 'The update did not work', text: state.error ?? undefined, bad: true, action: state.canRetry ? { label: 'Try again', run: 'retry' } : undefined };
      }
  }
  return state.updatedTo ? { key: `updated ${state.updatedTo}`, title: `Updated to Front Matter ${state.updatedTo}`, released: state.updatedTo, seen: true } : null;
}

/** In a few words, for the first screen: how it is, and what a click does. Null when this app can not update itself. */
export function updateShort(state: UpdateState | null): { text?: string; action?: { label: string; run: UpdateCommand } } | null {
  switch (state?.status) {
    case undefined:
    case 'disabled':
      return null;
    case 'idle':
      return { action: { label: 'check now', run: 'check' } };
    case 'checking':
      return { text: 'checking…' };
    case 'up-to-date':
      return { text: 'up to date', action: { label: 'check again', run: 'check' } };
    case 'available':
      return { text: state!.availableVersion ?? undefined, action: { label: 'download', run: 'download' } };
    case 'downloading':
      return { text: `downloading ${state!.percent ?? 0}%` };
    case 'downloaded':
      return { text: `${state!.downloadedVersion} is ready`, action: { label: 'restart', run: 'install' } };
    case 'installing':
      return { text: 'restarting…' };
    case 'error':
      return { text: 'did not work', action: { label: 'try again', run: state!.canRetry ? 'retry' : 'check' } };
  }
}

/** One line for the preferences. */
export function updateStatus(state: UpdateState): string {
  switch (state.status) {
    case 'disabled':
      return state.disabledReason ?? 'Updates are turned off.';
    case 'idle':
      return 'Not checked yet.';
    case 'checking':
      return 'Looking for a new version…';
    case 'up-to-date':
      return 'You have the newest version.';
    case 'available':
      return `Version ${state.availableVersion} is available.`;
    case 'downloading':
      return `Downloading version ${state.availableVersion}… ${state.percent ?? 0}%`;
    case 'downloaded':
      return `Version ${state.downloadedVersion} is ready. Restart the app to install it.`;
    case 'installing':
      return 'Restarting to install the update…';
    case 'error':
      return `That did not work: ${state.error ?? 'unknown error'}`;
  }
}
