# Releasing the Mac app

Releases work as those of Seshboard. You publish a release on GitHub, and [release.yml](../.github/workflows/release.yml) builds the app, signs it, has Apple check ("notarize") it, and attaches it. From then on:

- people download the `.dmg` from the releases page;
- `brew install --cask estruyf/tap/front-matter` installs it, or `front-matter@beta` for a test version;
- apps that are already installed offer it as an update.

`npm run package` makes an app for your own Mac only. That one does not update itself.

## Once

1. **Make the repository public.** The apps read its releases without signing in, so nobody gets anything from a private one. The workflow stops when it is private.
1. **Make a `dev` branch**, for the work on the next version. Releases come from `main`, and test versions from `dev`.
1. **Add the repository secrets.** They have the names and values of those of Seshboard. GitHub never shows a value again, so take them from where you keep them.

   | Secret | What it is |
   | --- | --- |
   | `MAC_CERTIFICATE_P12_BASE64` | The Developer ID Application certificate **with its private key**, exported from Keychain Access as a `.p12`, in base64 |
   | `MAC_CERTIFICATE_PASSWORD` | The password of that `.p12`. Leave it out if it has none |
   | `APPLE_ID` | The Apple account of the developer |
   | `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password, from https://account.apple.com under Sign-In and Security |
   | `APPLE_TEAM_ID` | The code between brackets in the name of the certificate |
   | `HOMEBREW_TAP_TOKEN` | A fine-grained token for `estruyf/homebrew-tap` only, with **Contents: read and write**. Without it, a release only skips Homebrew |

   ```sh
   base64 -i DeveloperID.p12 | gh secret set MAC_CERTIFICATE_P12_BASE64
   gh secret set APPLE_ID
   gh secret set APPLE_APP_SPECIFIC_PASSWORD
   gh secret set APPLE_TEAM_ID
   gh secret set HOMEBREW_TAP_TOKEN
   ```

   The last four ask for the value, so it does not end up in your shell history.
1. **Try it**: Actions → Release → Run workflow. Everything is built, signed and notarized, and stays with the run for a week. Nothing is published. GitHub only offers this once the workflow is on the default branch.

## Every version

On `dev`:

1. In [CHANGELOG.md](../CHANGELOG.md), rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD`, put a new, empty `## [Unreleased]` above it, and set `version` in `package.json` to the same. Leave the parts of its test versions: the notes of the release include them.
1. Run the [checks](../docs/development.md#checks). Also run `npm run test:update` when Electron, electron-updater or the packaging changed: people whose app can't update can't get the repair either.
1. Merge `dev` into `main` and push both.
1. Publish a release on GitHub with the tag `vX.Y.Z` on `main`. Leave the notes empty to get them from the changelog.
1. Try the update in an app you installed before, and the `.dmg` on another Mac or account.
1. Put the version in `src/data/desktop.ts` of the documentation site. The first time, set `download` there to `https://github.com/estruyf/frontmatter-desktop/releases/latest`.

A repair that can't wait: commit it on `main`, release it from there, and merge `main` back into `dev`.

**A test version** goes only to people who chose **Test versions too** in the preferences, or who installed one themselves: from the releases page, or with the cask `front-matter@beta`. Publish a *pre-release* with a tag like `v0.2.0-beta.1` on `dev`, of a version that is not released yet. First rename `## [Unreleased]` in the changelog to `## [0.2.0-beta.1] - YYYY-MM-DD`, put a new, empty `## [Unreleased]` above it, and push that. Its notes are that part only, or what is under Unreleased when you forgot. Leave `package.json` as it is: the version comes from the tag.

## How updates work

[updater.ts](updater.ts) looks 15 seconds after the start and every 4 hours, unless that is off in the preferences. It reads `latest-mac.yml` of the newest release, or `beta-mac.yml` for test versions. Nothing is downloaded or installed until someone clicks. Before the restart the window closes as always, so what was typed is saved, and who has unsaved changes can stay.

macOS only replaces the app by one with a signature of the same maker. Keep the app ID `dev.frontmatter.desktop` and the Apple team: with another one, no installed app can update any more.

To see the messages without a release, make a folder with a `latest-mac.yml`, serve it, and start the app with its address in `FM_UPDATE_FEED`. `FM_DISABLE_UPDATES=1` turns updates off.

## Homebrew

[homebrew/front-matter.rb](../homebrew/front-matter.rb) is where the cask is edited. Every release puts its version and checksum in a copy, and sends that to `estruyf/homebrew-tap`. A test version goes to `front-matter@beta`, which is made from the same file. That one stays at the last test version after a release: the app updates itself from there. Don't edit it there. If a release missed it:

```sh
VERSION=0.1.0 HOMEBREW_TAP_TOKEN=<token> ./homebrew/publish-cask.sh --push
```

Without `--push` it only shows the result.

## On your own Mac

`npm run release` makes the same files, in `dist-mac/release`. It uses the certificate in your keychain; when there are more, the one that is valid the longest. For Apple's notary service, keep the sign-in in your keychain once. This asks for the app-specific password:

```sh
xcrun notarytool store-credentials front-matter --apple-id <your Apple account> --team-id <your team ID>
```

To try only the signing, without having it notarized: `npm run release -- --sign-only`.

## When Apple refuses it

`xcrun notarytool history --keychain-profile front-matter` gives the ID, and `xcrun notarytool log <id> --keychain-profile front-matter` says what is wrong.
