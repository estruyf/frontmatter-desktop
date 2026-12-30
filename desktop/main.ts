// The app: one window on the local server, which does the work. This file is the
// only place that knows about Electron.

import { app, BrowserWindow, dialog, Menu, nativeTheme, type OpenDialogOptions, shell } from 'electron';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Preferences } from '../src/core/preferences';
import { startLocal } from '../src/local/server';
import { useShellEnv } from '../src/local/shell';
import { contextItems } from './context-menu';
import { Updater, whyDisabled } from './updater';
import { countUsage } from './usage';

/** The computer's own dialog. Hidden files are shown when the one that is set now is hidden too. */
async function ask(title: string, from: string | undefined, { properties = [], ...more }: OpenDialogOptions): Promise<string | null> {
  const options: OpenDialogOptions = { ...more, title, message: title, defaultPath: from, properties: [...properties, ...(from && /[\\/]\.[^\\/]/.test(from) ? ['showHiddenFiles' as const] : [])] };
  const picked = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  return picked.canceled ? null : (picked.filePaths[0] ?? null);
}

let local: Awaited<ReturnType<typeof startLocal>> | null = null;
let window: BrowserWindow | null = null;
/** The whole app is asked to stop, and not only its window. */
let quitting = false;
/** Called when someone chooses to stay, instead of closing the window. */
let stayed: (() => void) | null = null;

/** As high as the header of the page, which is the title bar. It leaves room for these buttons. */
const BAR = 42;
/** The buttons of Windows and Linux are drawn on the header, so in its colours. Those of a Mac are its own. */
const buttons = () => ({ height: BAR - 1, ...(process.platform !== 'darwin' && (nativeTheme.shouldUseDarkColors ? { color: '#131925', symbolColor: '#eceaf0' } : { color: '#ece9f0', symbolColor: '#0e131f' })) });
/** Behind the page, for the moment before it is there. */
const behind = () => (nativeTheme.shouldUseDarkColors ? '#0e131f' : '#f4f2f6');
nativeTheme.on('updated', () => {
  window?.setBackgroundColor(behind());
  if (process.platform !== 'darwin') {
    window?.setTitleBarOverlay(buttons());
  }
});

function show() {
  if (!local) {
    return;
  }
  if (window) {
    window.show();
    return window.focus();
  }
  const { origin, url } = local;
  window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 480,
    minHeight: 400,
    title: 'Front Matter',
    titleBarStyle: 'hidden',
    titleBarOverlay: buttons(),
    ...(process.platform === 'darwin' && { trafficLightPosition: { x: 18, y: 18 } }),
    backgroundColor: behind(),
    // The page is the site's own content next to ours: it gets no Node and no Electron.
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: true },
  });
  const own = (address: string) => address.startsWith(`${origin}/`);
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target) && !own(target)) {
      void shell.openExternal(target);
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (!own(target)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(target)) {
        void shell.openExternal(target);
      }
    }
  });
  window.webContents.on('context-menu', (_event, at) => {
    const page = window!.webContents;
    // The page knows what the click was about; see `src/ui/menu.ts`.
    void page.executeJavaScript('window.frontMatterMenu?.labels() ?? []').catch(() => []).then((labels: unknown) => {
      if (!window || page.isDestroyed()) {
        return;
      }
      const more = (Array.isArray(labels) ? labels.slice(0, 5) : []).map((label, i) => ({ label: String(label).slice(0, 80), click: () => void page.executeJavaScript(`window.frontMatterMenu?.run(${i})`, true).catch(() => {}) }));
      const items = contextItems(at, page, own, more);
      if (items.length > 0) {
        Menu.buildFromTemplate(items).popup({ window });
      }
    });
  });
  // With more pages open, the shortcut to close is for the tab. The menu of the system would
  // take it for the window.
  window.webContents.on('before-input-event', (event, input) => {
    const [held, other] = process.platform === 'darwin' ? [input.meta, input.control] : [input.control, input.meta];
    if (input.type === 'keyDown' && input.key.toLowerCase() === 'w' && held && !other && !input.alt && !input.shift) {
      event.preventDefault();
      if (!input.isAutoRepeat) {
        void window!.webContents.executeJavaScript('window.frontMatterTabs?.close() ?? false').catch(() => false).then((closed: unknown) => closed !== true && window?.close());
      }
    }
  });
  // What was typed a moment ago is written to its file first.
  let written = false;
  window.on('close', (event) => {
    if (written) {
      [written, quitting] = [false, false];
      return;
    }
    event.preventDefault();
    const [mine, all] = [window!, quitting];
    quitting = false;
    const soon = new Promise((done) => setTimeout(done, 3000));
    void Promise.race([soon, mine.webContents.executeJavaScript('window.frontMatterSave?.()').catch(() => {})]).then(() => {
      if (!mine.isDestroyed()) {
        written = true;
        if (all) {
          app.quit();
        } else {
          mine.close();
        }
      }
    });
  });
  // Without this, a page with unsaved changes would keep the window open without a word.
  window.webContents.on('will-prevent-unload', (event) => {
    const answer = dialog.showMessageBoxSync(window!, { type: 'warning', message: 'Leave without saving?', detail: 'There are changes that you did not save yet.', buttons: ['Stay', 'Leave'], defaultId: 0, cancelId: 0 });
    if (answer === 1) {
      event.preventDefault();
    } else {
      stayed?.();
    }
  });
  // There are no buttons in the header then, so it needs no room for them.
  const fills = (full: boolean) => void window?.webContents.executeJavaScript(`document.documentElement.classList.toggle('full-screen', ${full})`).catch(() => {});
  window.on('enter-full-screen', () => fills(true));
  window.on('leave-full-screen', () => fills(false));
  window.webContents.on('dom-ready', () => fills(!!window?.isFullScreen()));
  window.on('closed', () => (window = null));
  void window.loadURL(url);
}

/** Close the window as a person would, with everything saved. False when they choose to stay. */
const closeWindow = () =>
  new Promise<boolean>((done) => {
    if (!window) {
      return done(true);
    }
    stayed = () => done(false);
    window.once('closed', () => done(true));
    window.close();
  }).finally(() => (stayed = null));

// Only an app that was made to be released has this file, which says where its releases are.
const isReleased = () => app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'));

function startUpdater(preferences: Preferences): Updater {
  const feed = process.env.FM_UPDATE_FEED;
  return new Updater({
    version: app.getVersion(),
    channel: preferences.channel,
    auto: preferences.updates === 'on',
    disabledReason: whyDisabled({ off: !!process.env.FM_DISABLE_UPDATES, feed: !!feed, packaged: app.isPackaged, hasFeed: isReleased() }),
    marker: join(app.getPath('userData'), 'update.json'),
    feed,
    onState: () => void window?.webContents.executeJavaScript('window.frontMatterUpdates?.()').catch(() => {}),
    beforeInstall: closeWindow,
    installFailed: show,
    log: (message) => console.error(`Update: ${message}`),
  });
}

/** Opens the preferences too, where the answer is shown. */
async function checkForUpdates(updater: Updater) {
  updater.run('check');
  await inPage('frontMatterPreferences');
}

/** Lets the page show something the menu asks for. */
async function inPage(name: 'frontMatterPreferences' | 'frontMatterFeedback') {
  show();
  // A window that was just opened first has to load.
  for (let i = 0; i < 40 && window; i++) {
    if (await window.webContents.executeJavaScript(`window.${name}?.() ?? false`).catch(() => false)) {
      return;
    }
    await new Promise((done) => setTimeout(done, 250));
  }
}

/** The usual menu of a Mac app, and looking for an update. */
const macMenu = (updater: Updater) =>
  Menu.buildFromTemplate([
    {
      label: 'Front Matter',
      submenu: [
        { role: 'about' }, { id: 'check-updates', label: 'Check for Updates…', click: () => void checkForUpdates(updater) }, { type: 'separator' },
        { role: 'services' }, { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { role: 'help', submenu: [{ id: 'feedback', label: 'Give Feedback…', click: () => void inPage('frontMatterFeedback') }] },
  ]);

// While working on the app: its own list of sites, and next to the installed one.
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', `${app.getPath('userData')} (development)`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('before-quit', () => (quitting = true));
  app.on('second-instance', show);
  app.on('activate', show);
  app.on('window-all-closed', () => {
    // While working on the app, a closed window must not leave an old build running: the next
    // start would only bring that one back.
    if (process.platform !== 'darwin' || !app.isPackaged) {
      app.quit();
    }
  });
  // A running site is a process of ours: it stops with the app.
  let closing = false;
  // Only when the windows are gone: until then someone can still choose to stay and save.
  app.on('will-quit', (event) => {
    if (local && !closing) {
      closing = true;
      event.preventDefault();
      // Not `quit` again: when closing is quick, that is still inside this one and does nothing.
      setTimeout(() => app.exit(), 8000);
      void local.close().finally(() => app.exit());
    }
  });

  void app.whenReady().then(async () => {
    await useShellEnv();
    let updater: Updater | undefined;
    let count = false;
    local = await startLocal({
      dataDir: app.getPath('userData'),
      ui: join(import.meta.dirname, 'ui'),
      key: randomBytes(24).toString('hex'),
      version: app.getVersion(),
      system: `${process.platform === 'darwin' ? 'macOS' : process.platform} ${process.getSystemVersion()}`,
      host: {
        pickFolder: (title = 'Open the folder of your site', from) => ask(title, from, { properties: ['openDirectory', 'createDirectory'] }),
        refresh: useShellEnv,
        // Also for the menus and dialogs of the system.
        prefer: (preferences) => {
          nativeTheme.themeSource = preferences.theme;
          count = preferences.count === 'on';
          updater ??= startUpdater(preferences);
          updater.choose({ auto: preferences.updates === 'on', channel: preferences.channel });
        },
        updates: { state: () => updater!.state, run: (command) => updater!.run(command) },
        pickFile: (title, from, extensions) => ask(title, from, { properties: ['openFile'], ...(extensions.length > 0 && { filters: [{ name: extensions.map((e) => `.${e}`).join(', '), extensions }] }) }),
      },
    });
    Menu.setApplicationMenu(process.platform === 'darwin' ? macMenu(updater!) : null);
    show();
    updater!.start();
    app.on('will-quit', () => updater!.stop());
    if (isReleased()) {
      countUsage({ version: app.getVersion(), file: join(app.getPath('userData'), 'counted'), wanted: () => count });
    }
  }).catch((e: Error) => {
    // Without this there would be an icon in the Dock and nothing else.
    dialog.showErrorBox('Front Matter could not start', e.message);
    app.exit(1);
  });
}
