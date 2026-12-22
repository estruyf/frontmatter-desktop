// Create the GitHub App for local use, through GitHub's manifest flow: a page on this
// computer hands GitHub the settings, you confirm there, and GitHub sends back the ID and
// secret, which go into .dev.vars. They are never printed.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { parseEnv } from 'node:util';

export const readVars = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {});
export const isComplete = (vars) => !!(vars.GITHUB_CLIENT_ID && vars.GITHUB_CLIENT_SECRET && vars.GITHUB_APP_SLUG);

export const manifest = (port) => ({
  // Names are unique on GitHub; its page lets you change this one.
  name: 'Front Matter CMS local',
  url: 'https://frontmatter.codes',
  description: 'Edit Front Matter CMS sites in the browser. For use on my own computer.',
  redirect_url: `http://localhost:${port}/created`,
  callback_urls: [`http://localhost:${port}/api/auth/callback`, `http://127.0.0.1:${port}/api/auth/callback`],
  setup_url: `http://localhost:${port}/app`,
  // Also come back here after giving the app more repositories.
  setup_on_update: true,
  // That sign-in has no `state` value, so the app would refuse it.
  request_oauth_on_install: false,
  // Private: only the account that owns the app can install it.
  public: false,
  // GitHub wants an address, but nothing is sent to it.
  hook_attributes: { url: 'https://frontmatter.codes', active: false },
  default_permissions: { contents: 'write', metadata: 'read' },
  default_events: [],
});

const attribute = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const html = (body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Set up Front Matter</title>
<style>body{font:16px/1.55 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:12vh 20px;background:#f4f2f6;color:#0e131f}h1{line-height:1.2}button{font:inherit;font-weight:600;padding:12px 22px;border:0;border-radius:6px;background:#0e131f;color:#fff;cursor:pointer}input{font:inherit;display:block;width:100%;box-sizing:border-box;margin:4px 0 20px;padding:9px 11px;border:1px solid #bbb;border-radius:6px}</style>${body}</html>`;

/** Keep what is in the file, such as APP_BASE_URL, and fill in the three values. */
export function fillIn(text, values) {
  const lines = text.split('\n').filter((l) => !Object.keys(values).some((k) => new RegExp(`^\\s*(export\\s+)?${k}\\s*=`).test(l)));
  return [...lines.join('\n').trimEnd().split('\n').filter((l, i) => l || i > 0), ...Object.entries(values).map(([k, v]) => `${k}=${v}`), ''].join('\n');
}

/**
 * Resolves when the app exists and `file` holds its credentials.
 * @param {{ file: string, port: number, web?: string, api?: string, open?: boolean }} options
 */
export async function setup({ file, port, web = 'https://github.com', api = 'https://api.github.com', open = true }) {
  const state = randomBytes(24).toString('hex');
  let finish;
  const done = new Promise((resolve) => (finish = resolve));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
      res.end(html(body));
    };
    if (url.pathname === '/') {
      return send(200, `<h1>Create your GitHub App</h1>
<p>Front Matter signs in through a GitHub App of your own. It asks for one permission: reading and writing the contents of repositories you choose later.</p>
<p>GitHub opens with everything filled in. You only confirm the name.</p>
<form method="post" action="${attribute(web)}/settings/apps/new?state=${state}">
<input type="hidden" name="manifest" value="${attribute(JSON.stringify(manifest(port)))}">
<label>Organization that owns the repositories<input id="org" placeholder="Leave empty for your own account" autocomplete="off" spellcheck="false" pattern="[A-Za-z0-9\\-]+"></label>
<button>Continue on GitHub</button></form>
<script>const f=document.forms[0],a=f.action;f.onsubmit=()=>{const o=document.getElementById('org').value.trim();f.action=o?a.replace('/settings/','/organizations/'+encodeURIComponent(o)+'/settings/'):a}</script>`);
    }
    if (url.pathname !== '/created') {
      return send(404, '<h1>Not found</h1>');
    }
    const code = url.searchParams.get('code') ?? '';
    if (url.searchParams.get('state') !== state || !/^[\w-]+$/.test(code)) {
      return send(400, '<h1>This link is not valid</h1><p>Go <a href="/">back to the start</a>.</p>');
    }
    try {
      const answer = await fetch(`${api}/app-manifests/${code}/conversions`, { method: 'POST', headers: { accept: 'application/vnd.github+json', 'user-agent': 'frontmatter-web' } });
      const app = await answer.json().catch(() => ({}));
      if (!answer.ok || !app.client_id || !app.client_secret || !app.slug) {
        throw new Error(`GitHub answered ${answer.status}.`);
      }
      // The answer also holds a private key. This app acts as the signed-in person and has
      // no use for it, so it is not kept.
      const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
      writeFileSync(file, fillIn(before, { GITHUB_CLIENT_ID: app.client_id, GITHUB_CLIENT_SECRET: app.client_secret, GITHUB_APP_SLUG: app.slug }), { mode: 0o600 });
      chmodSync(file, 0o600);
      send(200, `<h1>${attribute(app.name ?? app.slug)} is ready</h1><p id="s">Starting the editor…</p>
<script>const t=setInterval(()=>fetch('/icon.svg').then(r=>{if(r.ok){clearInterval(t);location.replace('/')}},()=>{}),700)</script>`);
      res.once('close', finish);
    } catch (e) {
      send(502, `<h1>The app was not set up</h1><p>${attribute(e.message)} If it now exists in <a href="${attribute(web)}/settings/apps">your GitHub Apps</a>, delete it there and <a href="/">try again</a>.</p>`);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', () => reject(new Error(`Port ${port} is in use. Stop what runs there, or choose another one: PORT=${port + 1}`)));
    server.listen(port, '127.0.0.1', resolve);
  });
  const start = `http://localhost:${port}`;
  console.log(`\n  First create your GitHub App. It takes a minute: ${start}\n`);
  if (open) {
    const [command, ...args] = { darwin: ['open'], win32: ['cmd', '/c', 'start'] }[process.platform] ?? ['xdg-open'];
    spawn(command, [...args, start], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
  await done;
  await new Promise((resolve) => (server.close(resolve), server.closeAllConnections()));
  console.log('  Your GitHub App is ready, and its credentials are in .dev.vars.\n');
}
