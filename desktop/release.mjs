// How the Mac app for other people is packaged. `npm run release` uses this and says
// which certificate to sign with; see RELEASING.md. An app made with this updates itself from
// the releases on GitHub (`desktop/updater.ts`); one made with `npm run package` does not.

import { signAsync } from '@electron/osx-sign';
import { fileURLToPath } from 'node:url';
import base from './builder.mjs';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const entitlements = root('desktop/entitlements.plist');

export default {
  ...base,
  directories: { ...base.directories, output: root('dist-mac/release') },
  forceCodeSigning: true,
  // Where the app looks for updates, and what makes the file it reads there: latest-mac.yml, or
  // beta-mac.yml. Nothing is uploaded from here; .github/workflows/release.yml does that.
  publish: { provider: 'github', owner: 'estruyf', repo: 'frontmatter-desktop', releaseType: 'release', ...(process.env.FM_CHANNEL === 'beta' && { channel: 'beta' }) },
  mac: {
    ...base.mac,
    // The .dmg is to download, and the .zip is what updates and Homebrew install.
    target: ['dmg', 'zip'],
    identity: process.env.FM_SIGN_WITH,
    // electron-builder itself signs with the name of the certificate. After renewing one there
    // are two with that name, and codesign refuses to choose. Here it is the fingerprint.
    sign: (options) => signAsync({ ...options, identity: process.env.FM_SIGN_WITH }),
    hardenedRuntime: true,
    entitlements,
    entitlementsInherit: entitlements,
    notarize: process.env.FM_NOTARIZE === 'yes',
  },
  // The .dmg changes after this, when it is signed, so a summary of its content would be wrong.
  dmg: { ...base.dmg, writeUpdateInfo: false },
};
