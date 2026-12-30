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
  // The window with the app to drag. Its picture comes from `installer.svg`.
  dmg: {
    title: 'Front Matter',
    background: root('desktop/installer.tiff'),
    icon: root('desktop/icon.icns'),
    iconSize: 112,
    iconTextSize: 13,
    contents: [
      { x: 176, y: 221, type: 'file' },
      { x: 484, y: 221, type: 'link', path: '/Applications' },
      // The window needs these two. Finder shows them to who has hidden files on, so they get a
      // place out of sight. That is only possible by naming them as files to put there.
      { x: 176, y: 900, type: 'file', path: root('desktop/installer.tiff'), name: '.background.tiff' },
      { x: 484, y: 900, type: 'file', path: root('desktop/icon.icns'), name: '.VolumeIcon.icns' },
    ],
  },
};
