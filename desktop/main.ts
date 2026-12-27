// The desktop app: one window on the local server, which does the work. This file is the
// only place that knows about Electron.

import { app, BrowserWindow, dialog, Menu, type OpenDialogOptions, shell } from 'electron';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { startLocal } from '../src/local/server';

/** An app started from the Dock gets a bare PATH. Git, Node and the site's own tools are on
 *  the one the person's shell has, so ask that shell. */
async function shellPath(): Promise<void> {
  if (process.platform === 'win32') {
    return;
  }
  const shellName = process.env.SHELL || '/bin/zsh';
  const found = await new Promise<string>((resolve) => {
    execFile(shellName, ['-ilc', 'printf "__FM__%s__FM__" "$PATH"'], { timeout: 5000, env: { ...process.env, DISABLE_AUTO_UPDATE: 'true' } }, (_error, stdout) => resolve(/__FM__(.*)__FM__/s.exec(String(stdout))?.[1] ?? ''));
  });
  if (found) {
    process.env.PATH = found;
  }
}

/** The computer's own dialog. Hidden files are shown when the one that is set now is hidden too. */
async function ask(title: string, from: string | undefined, { properties = [], ...more }: OpenDialogOptions): Promise<string | null> {
  const options: OpenDialogOptions = { ...more, title, message: title, defaultPath: from, properties: [...properties, ...(from && /[\\/]\.[^\\/]/.test(from) ? ['showHiddenFiles' as const] : [])] };
  const picked = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  return picked.canceled ? null : (picked.filePaths[0] ?? null);
}

let local: Awaited<ReturnType<typeof startLocal>> | null = null;
let window: BrowserWindow | null = null;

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
    backgroundColor: '#15171c',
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
  // Without this, a page with unsaved changes would keep the window open without a word.
  window.webContents.on('will-prevent-unload', (event) => {
    const answer = dialog.showMessageBoxSync(window!, { type: 'warning', message: 'Leave without saving?', detail: 'There are changes that you did not save yet.', buttons: ['Stay', 'Leave'], defaultId: 0, cancelId: 0 });
    if (answer === 1) {
      event.preventDefault();
    }
  });
  window.on('closed', () => (window = null));
  void window.loadURL(url);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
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
    await shellPath();
    local = await startLocal({
      dataDir: app.getPath('userData'),
      ui: join(import.meta.dirname, 'ui'),
      key: randomBytes(24).toString('hex'),
      host: {
        pickFolder: (title = 'Open the folder of your site', from) => ask(title, from, { properties: ['openDirectory', 'createDirectory'] }),
        pickFile: (title, from, extensions) => ask(title, from, { properties: ['openFile'], ...(extensions.length > 0 && { filters: [{ name: extensions.map((e) => `.${e}`).join(', '), extensions }] }) }),
      },
    });
    if (process.platform !== 'darwin') {
      Menu.setApplicationMenu(null);
    }
    show();
  });
}
