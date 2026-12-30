# Front Matter for desktop

Front Matter CMS as an app of its own: open the folder of your site, and write, manage and publish its pages. It reads the same `frontmatter.json` as the VS Code extension. You don't need VS Code for it.

- **Home**: go on with the page you had open last, and see which drafts are waiting.
- **Pages**: search and filter your pages, create, edit, rename, move and delete them. Every page you open gets a tab, and you can read a second one beside it.
- **Writing**: choose a heading below the text to jump to it. **With preview** shows how it reads, or your own site, and **Focus** leaves only the text. Pages save themselves; turn that off under App preferences. The editor estimates reading time at 200 words per minute, excluding code blocks. Press Ctrl/Cmd+K to paste a URL, search published pages by title or path, or link to a heading. Page links use the site's preview path settings and Markdown-style heading anchors; check the result if your site generates custom URLs or heading IDs.
- **Slugs**: click **Generate slug** or **Update slug** above a slug field to use the current title and the content type's slug template, falling back to the site's settings. The slug gets the configured prefix and suffix; other fields with `{{slug}}` as their default get the bare slug. This does not rename the file.
- **Calendar**: what was published when. Drafts without a date are next to it, to plan on a day.
- **Raw**: the button above the text shows the whole file of a page, with its front matter, to change by hand. The fields next to it follow, and front matter with a mistake is never saved.
- **Languages**: turn them on under Site settings → Languages. In the list of pages you see which languages a page is in and what is not translated yet. Your AI tool can translate a page, and you read it over next to the original.
- **Pasting**: text from Word, Google Docs or a web page keeps its headings, lists, links and tables. An address pasted on selected words makes a link of them. The address of a YouTube or Vimeo video, on a line of its own, becomes a player: with your own snippet for it if you have one. With Shift, only the text is pasted.
- **Smaller images**: under Site settings → Basics you say how wide and high an added image may be, and whether it becomes WebP. This is kept in `frontMatter.media.optimize`, which only this app reads. Without it, only an image that is too large to add is made smaller. Location and other camera details are not kept in an image that is made smaller or changed to WebP.
- **A size per image field**: under Site settings → Page types, an image field can ask for its own size, such as 1200 × 630 for a cover. An image you upload there is made that size. When it has another shape, you choose which part to keep. With only a width or a height, it keeps its shape. An image that is too small is not made larger, and one that is already on the site stays as it is: the field says so when the size is different. This is kept in `imageSize` of the field, which only this app reads.
- **Media, Tags, Snippets, Site data**: what you use again. Snippets are made on the same screen: type the text, put in what there is to fill in with a button, and try it next to it. You also make site data there: pick the fields, groups included, and see the form next to them.
- **Preview**: runs your site's own dev server and shows it next to the text. A change is there as soon as it is saved. Click a text or an image to go to it in the page or its details. A button above the site turns that off, to use its links.
- **Publish**: what you save is in the folder. Publishing sends it to your site's repository with Git: you see what changed, leave out what has to wait, and get what others published. When someone changed the same page, you combine the two versions. Every page has its history, and you can work on a branch.
- **Site settings**: page types, folders and the general settings in `frontmatter.json`. A folder without that file gets a setup screen, on one page, with what was found filled in. AI can suggest page types, fields and folders, during setup or later with **Improve with AI**.
- **Scripts**: your custom scripts, with questions, field updates and the files they make.
- **AI**: suggestions for fields, changes in the text and a chat beside the page, through a tool you already have, such as Claude Code or GitHub Copilot CLI.
- **Updates**: the app says when there is a new version, and downloads and installs it when you choose to. Under App preferences you can turn that off, or get test versions too.

This is a first version, for macOS, to try out with a few people.

## Start it

You need Node.js 24, and Git to publish.

```sh
npm install
npm run dev
```

The first screen has the ways to begin: start a new site, open a folder, or get a site from GitHub or another address. This version keeps its own list of sites and preferences, apart from an installed app.

Try it on a copy of your site first: a save writes straight to the files in the folder.

`npm run package` makes an app for your own Mac, in `dist-mac`. The app for other people is signed and notarized: see [RELEASING.md](desktop/RELEASING.md).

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

## Not supported yet

The plans are in [BACKLOG.md](BACKLOG.md), and [PARITY.md](PARITY.md) compares the app with the VS Code extension.

- Windows and Linux.
- Editing fields in TOML or JSON front matter. The whole file can be edited by hand.
- Scripts that ask for Copilot (`promptCopilot`).
- Page folders with `{{placeholders}}`, and Hexo post asset folders.
- Content files over 1 MB: they are not listed.
- Local recovery covers pages, not unsaved settings or data files.

## License

[MIT](LICENSE)
