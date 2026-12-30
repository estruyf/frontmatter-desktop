# Working on the app

You need a Mac, Node.js 24 and Git.

```sh
npm install
npm run dev
```

This builds the app and opens it. It keeps its own list of sites and preferences, apart from an installed app, and does not update itself. Try it on a copy of your site first: a save writes straight to the files in the folder.

`npm run package` makes an app for your own Mac, in `dist-mac`. The app for other people is signed and notarized: see [RELEASING.md](../desktop/RELEASING.md).

## How it works

- **The folder is the site.** There is no copy and no database: a save writes the file on disk, and other programs see it right away.
- **A server on your computer does the work.** The window talks to it over 127.0.0.1, on a port and with a key that are new at every start. It refuses requests from another site or program, and nobody else on your network can reach it.
- **Your sites run on your computer, as you.** Starting one installs its packages when there are none yet, and runs its code. Scripts do what they always do: one that posts to another service really posts. Only start sites you trust. Code that a site adds to the app itself, such as `frontmatter.config.js` and `extensibility.scripts`, waits until you say that you trust the folder.
- **Git does the publishing,** with the sign-in it has on your computer. The app never sees a password. Without Git, you can still write.
- **Saving changes only what you changed.** Only the lines of an edited field are rewritten, so comments, order and quotes in the rest of the front matter stay.
- **Nobody's work is overwritten.** If the file changed in the meantime, edits to different fields are combined. For the same field, or the text, you choose.
- **Local recovery.** “Saved on this device” means the app keeps a copy of a page with changes that are not saved yet, with its new images. After a restart you can restore or discard it.
- **Only content can be written from a page.** That is Markdown files, PNG, JPEG, GIF, WebP and AVIF images, videos, sound files, PDFs, and the data files named in the site's settings. An image can be 8 MB, and the other files 40 MB.
- **Changing settings leaves the rest of the file alone.** Comments and order stay, and you see the changed lines before you save.
- **Astro's collections are read, not run.** The app parses `src/content.config.ts` and the local files it imports, and makes fields from the Zod schemas. What has no counterpart in a form is listed.
- **Images go in the way your site wants.** Adding an image or video offers the snippets marked with `isMediaSnippet`, filled in with the caption the extension saved. As in the extension, `[[caption]]` is escaped for HTML and `[[&mediaUrl]]` is not.
- **New folders for images** are kept in the app until the first file, because Git has no empty folders.
- **Submodules work.** Publishing sends the content folder's own repository first, and then the site that points at it.
- **Variables for your site** (API keys and the like) are set under Preview → Details → Start settings. They are kept on this computer, and are not encrypted.

## Folders

| Folder | What is in it |
| --- | --- |
| `src/core` | The Front Matter rules, without browser or server code: settings, content types, fields, dates, front matter edits, merging |
| `src/local` | The server in the app: files, Git, settings, scripts and the AI tools |
| `src/ui` | The React interface |
| `runner` | The dev server and the scripts of a site |
| `desktop` | The Electron window, and how the app is packaged and released |
| `homebrew` | The Homebrew cask |
| `scripts` | Building, releasing, and running the app in a browser |
| `test` | Unit tests and browser tests |

## Checks

```sh
npm run check
npm run lint
npm test
npm run build                 # the browser tests use this build
npm run test:e2e              # needs Google Chrome
npm run test:e2e -- upload    # only scenarios with "upload" in their name
npm run test:window           # the real window
npm run test:update           # really updates a signed test app; needs the Developer ID certificate
```

`npm run local -- <folder>` runs the server without the window, to open the app in a browser. Build it first.
