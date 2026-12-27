// Settings that come from somewhere else than the site's own files: a function the site
// keeps in `frontmatter.config.js`, and files it extends from an address on the internet.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { locate } from './files';

const MARK = '\n__FM_CONFIG__';
const TIMEOUT = 15_000;

// Runs in a process of its own: the site's code can not reach the app, and a function that
// never returns is stopped. A file with `module.exports` in a package that says it holds
// modules can not be imported, so that is tried the old way.
const RUNNER = `
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
const file = process.argv[1];
const pick = (m) => (typeof m === 'function' ? m : typeof m?.default === 'function' ? m.default : typeof m?.default?.default === 'function' ? m.default.default : null);
let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
let fn = null;
let failed = null;
try {
  fn = pick(await import(pathToFileURL(file).href));
} catch (e) {
  failed = e;
}
if (!fn) {
  try {
    const module = { exports: {} };
    new Function('module', 'exports', 'require', '__filename', '__dirname', readFileSync(file, 'utf8'))(module, module.exports, createRequire(file), file, dirname(file));
    fn = pick(module.exports);
  } catch (e) {
    failed ??= e;
  }
}
if (!fn) {
  throw failed ?? new Error('The file does not export a function.');
}
const result = await fn(JSON.parse(input));
process.stdout.write(${JSON.stringify(MARK)} + JSON.stringify(result ?? null), () => process.exit(0));
`;

type Raw = Record<string, unknown>;
const ran = new Map<string, { key: string; result: Raw | null; error?: string }>();

/** Let the site's own function change its settings. Resolves with null and the reason when
 *  it fails: the site then works with the settings as they are in its files. */
export async function runDynamicConfig(root: string, path: string, raw: Raw): Promise<{ raw: Raw | null; error?: string }> {
  const file = await locate(root, path).catch(() => null);
  const info = file ? await stat(file).catch(() => null) : null;
  if (!file || !info?.isFile()) {
    return { raw: null, error: `“${path}” is not in the folder.` };
  }
  const input = JSON.stringify(raw);
  const key = `${info.size}:${Math.round(info.mtimeMs)}:${createHash('sha1').update(input).digest('hex')}`;
  const before = ran.get(file);
  if (before?.key === key) {
    return { raw: before.result, error: before.error };
  }
  const answer = await new Promise<{ raw: Raw | null; error?: string }>((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', RUNNER, file], { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => (child.kill('SIGKILL'), resolve({ raw: null, error: 'it took too long' })), TIMEOUT);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    child.on('error', (e) => (clearTimeout(timer), resolve({ raw: null, error: e.message })));
    child.on('close', () => {
      clearTimeout(timer);
      const at = out.lastIndexOf(MARK);
      try {
        const value: unknown = at < 0 ? undefined : JSON.parse(out.slice(at + MARK.length));
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          return resolve({ raw: value as Raw });
        }
        resolve({ raw: null, error: at < 0 ? err.trim().split('\n').filter((l) => /Error|error/.test(l)).pop() || 'it stopped without an answer' : 'it did not return settings' });
      } catch {
        resolve({ raw: null, error: 'its answer could not be read' });
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
  ran.set(file, { key, result: answer.raw, error: answer.error });
  return answer;
}

const fetched = new Map<string, { at: number; text: string | null }>();
const FRESH = 5 * 60_000;

/** Settings files the site extends from the internet, by address. Kept for a few minutes,
 *  and the last good answer is used when the address can not be reached. */
export async function fetchExtends(urls: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(
    urls.slice(0, 10).map(async (url) => {
      const before = fetched.get(url);
      if (!before || Date.now() - before.at > FRESH) {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'follow', headers: { accept: 'application/json' } });
          const text = res.ok ? await res.text() : null;
          if (text !== null && text.length <= 2_000_000) {
            fetched.set(url, { at: Date.now(), text });
          } else if (!before) {
            fetched.set(url, { at: Date.now(), text: null });
          }
        } catch {
          fetched.set(url, { at: Date.now(), text: before?.text ?? null });
        }
      }
      const text = fetched.get(url)?.text;
      if (typeof text === 'string') {
        out[url] = text;
      }
    }),
  );
  return out;
}
