// `npm run release`: the Mac app for other people, signed and notarized by Apple: a
// .dmg and a .zip in dist-mac/release, with the file that offers it as an update.
// With `-- --sign-only` nothing is sent to Apple: to try the signing.
// What it needs once is in desktop/RELEASING.md. On GitHub, .github/workflows/release.yml runs it.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { certificate } from './certificate.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const signOnly = process.argv.includes('--sign-only');
const { APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID, FM_NOTARY_PROFILE: profile = 'front-matter' } = process.env;
/** How to sign in to Apple's notary service: with these variables, as on GitHub, or with what is kept in the keychain. */
const given = [APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID];
const signIn = given.every(Boolean) ? ['--apple-id', APPLE_ID, '--password', APPLE_APP_SPECIFIC_PASSWORD, '--team-id', APPLE_TEAM_ID] : ['--keychain-profile', profile];
// On GitHub the version is that of the release.
const version = process.env.FM_VERSION || JSON.parse(readFileSync(`${root}package.json`, 'utf8')).version;
const channel = /-beta\./.test(version) ? 'beta' : 'latest';
const out = `${root}dist-mac/release`;
const app = `${out}/mac-arm64/Front Matter.app`;
const dmg = `${out}/Front-Matter-${version}-arm64.dmg`;
const zip = dmg.replace(/dmg$/, 'zip');
const feed = `${out}/${channel}-mac.yml`;

const read = (program, args) => execFileSync(program, args, { cwd: root, encoding: 'utf8', maxBuffer: 50_000_000, stdio: ['ignore', 'pipe', 'pipe'] });
const stop = (why) => {
  console.error(`\n${why}`);
  process.exit(1);
};

/** What goes wrong is said by the program itself. The arguments are not shown: a password can be in them. */
const run = (program, args, env = {}) => {
  try {
    execFileSync(program, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  } catch {
    stop(`${program} ${args[0]} did not work, so there is no new version.`);
  }
};

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  stop('This makes the app for Macs with Apple silicon, and has to run on one.');
}
if (!signOnly && read('git', ['status', '--porcelain']).trim()) {
  stop('There are changes that are not committed. Commit them first, so it is known what is in this version.');
}
const sign = certificate();
if (!sign) {
  stop('There is no valid "Developer ID Application" certificate in the keychain. See desktop/RELEASING.md.');
}
if (!signOnly) {
  if (given.some(Boolean) && !given.every(Boolean)) {
    stop('APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID have to be set together. See desktop/RELEASING.md.');
  }
  if (process.env.CI && !given.every(Boolean)) {
    stop('The secrets APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID are missing. See desktop/RELEASING.md.');
  }
  try {
    read('xcrun', ['notarytool', 'history', ...signIn]);
  } catch (e) {
    stop(`Signing in to Apple's notary service did not work. See desktop/RELEASING.md.\n${String(e.stderr ?? '').trim()}`);
  }
}
console.log(`Front Matter ${version}, signed with ${sign.hash.slice(0, 8)}… (valid until ${sign.until.toISOString().slice(0, 10)})`);

// An older one must not be taken for the result of this run.
rmSync(out, { recursive: true, force: true });
// npm can leave out what a package does after installing, and then Electron itself is missing.
run('node', ['node_modules/electron/install.js']);
run('node', ['scripts/build-desktop.mjs']);
// This also has the app itself notarized, so it opens on a Mac that is offline.
run('npx', ['electron-builder', '--mac', '--arm64', '--publish', 'never', '--config', 'desktop/release.mjs'], { FM_CHANNEL: channel, FM_SIGN_WITH: sign.hash, FM_NOTARIZE: signOnly ? 'no' : 'yes', ...(!given.every(Boolean) && { APPLE_KEYCHAIN_PROFILE: profile }) });

run('codesign', ['--force', '--timestamp', '--sign', sign.hash, dmg]);
if (!signOnly) {
  run('xcrun', ['notarytool', 'submit', dmg, ...signIn, '--wait']);
  run('xcrun', ['stapler', 'staple', dmg]);
}

run('codesign', ['--verify', '--deep', '--strict', app]);
run('codesign', ['--verify', '--strict', dmg]);
if (!signOnly) {
  // What macOS asks itself when someone opens what they downloaded.
  run('xcrun', ['stapler', 'validate', app]);
  run('xcrun', ['stapler', 'validate', dmg]);
  run('spctl', ['--assess', '--type', 'execute', '--verbose', app]);
  run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose', dmg]);
}
// What the app of everyone reads and installs. After a mistake here it can not repair itself either.
const offered = readFileSync(feed, 'utf8');
if (![`version: ${version}\n`, `url: ${basename(zip)}\n`, createHash('sha512').update(readFileSync(zip)).digest('base64')].every((part) => offered.includes(part))) {
  stop(`${basename(feed)} is not about ${basename(zip)}:\n${offered}`);
}
if (!existsSync(`${app}/Contents/Resources/app-update.yml`)) {
  stop('The app does not know where to look for updates: app-update.yml is missing.');
}
console.log(`\n${signOnly ? 'Signed, not notarized: other Macs still refuse it.' : 'Ready to publish.'}\n${[dmg, zip, feed].join('\n')}`);
