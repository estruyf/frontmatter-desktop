// How the Mac app is packaged: `npm run desktop:mac` puts Front Matter.app and a .dmg in
// dist-mac. It is signed for the computer it is built on only. To give it to someone else it
// needs a Developer ID signature and Apple's notarization.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const { version } = JSON.parse(readFileSync(root('node_modules/electron/package.json'), 'utf8'));

export default {
  appId: 'dev.frontmatter.desktop',
  productName: 'Front Matter',
  copyright: 'Front Matter',
  // Everything is bundled, so there is nothing to install or rebuild. Without the second line
  // the packages of this repository would come along.
  files: ['**/*', '!**/node_modules/**'],
  directories: { app: root('dist-desktop'), output: root('dist-mac') },
  electronVersion: version,
  electronDist: root('node_modules/electron/dist'),
  npmRebuild: false,
  electronLanguages: ['en'],
  publish: null,
  mac: {
    target: ['dmg', 'dir'],
    category: 'public.app-category.productivity',
    icon: root('desktop/icon.icns'),
    identity: '-',
    hardenedRuntime: false,
    artifactName: 'Front-Matter-${version}-${arch}.${ext}',
  },
  dmg: { title: 'Front Matter' },
};
