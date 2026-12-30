// Writes src/core/settings-schema.json from the settings the VS Code extension declares, so
// that the settings screen here knows every one of them.
//   node scripts/settings-schema.mjs ../path/to/vscode-front-matter

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const extension = process.argv[2];
if (!extension) {
  throw new Error('Give the folder of the vscode-front-matter repository.');
}
const pkg = JSON.parse(readFileSync(join(extension, 'package.json'), 'utf8'));
const words = JSON.parse(readFileSync(join(extension, 'package.nls.json'), 'utf8'));
const say = (text) =>
  String(words[String(text ?? '').replace(/%/g, '')] ?? text ?? '')
    // The links are to the docs and to VS Code itself; the address of the docs is made here.
    .replace(/\s*\[Docs\]\([^)]*\)/g, '')
    .replace(/\s*-?\s*\[View in VS Code\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`/g, '')
    .trim();

const settings = Object.entries(pkg.contributes.configuration.properties).map(([key, p]) => {
  const types = [p.type].flat().filter((t) => t !== 'null');
  const items = p.items && !Array.isArray(p.items) ? p.items : undefined;
  return {
    key,
    group: p.scope ?? 'Other',
    // What kind of control fits: a list of plain texts is easier than JSON.
    kind: p.enum ? 'choice' : types.length === 1 && types[0] === 'array' && items?.type === 'string' && !items.enum ? 'texts' : types.length === 1 && ['boolean', 'string', 'number'].includes(types[0]) ? types[0] : 'json',
    ...(p.enum ? { choices: p.enum } : {}),
    ...(p.default !== undefined && p.default !== null ? { default: p.default } : {}),
    description: say(p.markdownDescription ?? p.description),
    ...(p.deprecationMessage || p.markdownDeprecationMessage ? { deprecated: say(p.markdownDeprecationMessage ?? p.deprecationMessage) } : {}),
  };
});
writeFileSync(new URL('../src/core/settings-schema.json', import.meta.url), `${JSON.stringify({ version: pkg.version, settings }, null, 1)}\n`);
console.log(`${settings.length} settings of version ${pkg.version}.`);
