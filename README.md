# Front Matter web

Front Matter CMS in the browser: sign in with GitHub, pick a repository, and work on your site. It reads the same `frontmatter.json` as the VS Code extension.

- **Home**: go on with the page you had open last, and see which drafts are waiting.
- **Pages**: search and filter your pages, create, edit and delete them. Every page you open gets a tab, and you can read a second one beside it. Save a draft and go on later, or publish. Publishing is one commit, also for several pages: the card at the bottom of the sidebar says what is not online yet.
- **Writing**: choose a heading below the text to jump to it. **With preview** shows how it reads, or your own site, and **Focus** leaves only the text. In the desktop app pages save themselves; turn that off under App preferences. The editor estimates reading time at 200 words per minute, excluding code blocks. Press Ctrl/Cmd+K to paste a URL, search published pages by title or path, or link to a heading. Page links use the site's preview path settings and Markdown-style heading anchors; check the result if your site generates custom URLs or heading IDs.
- **Slugs**: click **Generate slug** or **Update slug** above a slug field to use the current title and the content type's slug template, falling back to the site's settings. The slug gets the configured prefix and suffix; other fields with `{{slug}}` as their default get the bare slug. This does not rename the file.
- **Calendar**: what was published when. Drafts without a date are next to it, to plan on a day.
- **Raw**: the button above the text shows the whole file of a page, with its front matter, to change by hand. The fields next to it follow, and front matter with a mistake is never saved.
- **Languages**: turn them on under Site settings → Languages. In the list of pages you see which languages a page is in and what is not translated yet. In the desktop app your AI tool can translate a page, and you read it over next to the original.
- **Pasting**: text from Word, Google Docs or a web page keeps its headings, lists, links and tables. An address pasted on selected words makes a link of them. The address of a YouTube or Vimeo video, on a line of its own, becomes a player: with your own snippet for it if you have one. With Shift, only the text is pasted.
- **Smaller images**: under Site settings → Basics you say how wide and high an added image may be, and whether it becomes WebP. This is kept in `frontMatter.media.optimize`, which only this app reads. Without it, only an image that is too large to add is made smaller. Location and other camera details are not kept in an image that is made smaller or changed to WebP.
- **A size per image field**: under Site settings → Page types, an image field can ask for its own size, such as 1200 × 630 for a cover. An image you upload there is made that size. When it has another shape, you choose which part to keep. With only a width or a height, it keeps its shape. An image that is too small is not made larger, and one that is already on the site stays as it is: the field says so when the size is different. This is kept in `imageSize` of the field, which only this app reads.
- **Media, Tags, Snippets, Site data**: what you use again. Snippets are made on the same screen: type the text, put in what there is to fill in with a button, and try it next to it. In the desktop app you also make site data there: pick the fields, groups included, and see the form next to them.
- **Preview**: runs your site's own dev server and shows it next to the text, with changes you have not saved yet. Click a text or an image there to go to it in the page or its details. A button above the site turns that off, to use its links.
- **Site settings**: page types, folders and the general settings in `frontmatter.json`. A repository without that file gets a setup screen, on one page, with what was found filled in. In the desktop app AI can suggest page types, fields and folders, during setup or later with **Improve with AI**.
- **Scripts**: your custom scripts, with questions, field updates and the files they make.

This is a first version, meant to try out with a few people.

## Try it without GitHub

```sh
npm install
npm run demo
```

This opens a sample site on http://127.0.0.1:4322, with a fake GitHub on your own computer. Nothing is sent anywhere, and saves are gone when you stop it.

## Use it with real repositories

```sh
npm run dev
```

The first time, this opens a page that creates a GitHub App for you: confirm its name on GitHub, and the credentials land in `.dev.vars`. Git ignores that file; keep it that way. Then sign in and choose the repositories the app may use.

The app is private, so it can only be installed on the account that owns it. If your repositories belong to an organization, enter that on the setup page. A submodule needs the same: give the app access to that repository too.

To start over, delete the app in [your GitHub Apps](https://github.com/settings/apps) and remove `.dev.vars`.

Try it on a test repository first: publishing commits straight to the branch.

**Sites run on your computer in this mode.** Starting one downloads it to `.workspaces/dev`, installs its packages and runs its code as you. Only start sites you trust. In that copy, sites and scripts do what they always do: a script that posts to another service really posts.

## Putting it online

Online, every person and site gets its own Cloudflare container. You need the Workers Paid plan, also without containers: the free plan allows 50 requests to GitHub at a time, and too little computing time for a site with many pages. To build the container image, Docker has to run on your computer.

You can start without containers and add them later. See the end of this part.

Only the GitHub accounts you name in `ALLOWED_USERS` can use it. Without that list, nobody can sign in: anyone who gets in can start containers that you pay for.

1. Create a second GitHub App for the online version at https://github.com/settings/apps/new, and generate a client secret for it:

   | Setting | Value |
   | --- | --- |
   | Callback URL | `https://<your domain>/api/auth/callback` |
   | Expire user authorization tokens | On |
   | Request user authorization (OAuth) during installation | Off. That flow has no `state` value, so the app refuses it |
   | Setup URL | `https://<your domain>/app`, with "Redirect on update" on |
   | Webhook → Active | Off |
   | Repository permissions → Contents | Read and write. "Metadata: read" is added by itself |
   | Where can this app be installed | "Any account" if other people will use it |

1. Have two domains on Cloudflare: one for the app, and a **separate** one for running sites, so a site's code can't get at the app's cookies. Give the second one a proxied wildcard DNS record (`*`).
1. Fill in `routes` and `PREVIEW_HOST` in `wrangler.production.jsonc`.
1. Deploy, and set the secrets once:

   ```sh
   npm run deploy
   npx wrangler secret put GITHUB_CLIENT_ID --config wrangler.production.jsonc
   npx wrangler secret put GITHUB_CLIENT_SECRET --config wrangler.production.jsonc
   npx wrangler secret put GITHUB_APP_SLUG --config wrangler.production.jsonc
   npx wrangler secret put ALLOWED_USERS --config wrangler.production.jsonc
   ```

   `ALLOWED_USERS` is a list of GitHub logins, such as `octocat, hubot`. Run that command again to change it; there is no need to deploy. Someone you take off the list is refused from their next click, but a site they have running only stops when nobody has used it for ten minutes. If someone renames their GitHub account, update the list, because their old name can be taken by somebody else. `*` lets everyone in.

A container stops ten minutes after the last request, and at most ten run at once (`max_instances`). When it stops, its copy of the site is gone; the next start downloads it again. Changing the client secret signs everyone out and makes saved variables unreadable.

### Without containers

This gives you everything except **Site** and scripts. It needs no Docker, and only the domain of the app. Create the GitHub App as above, and then:

```sh
npx wrangler login
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GITHUB_APP_SLUG
npx wrangler secret put ALLOWED_USERS
npm run build && npx wrangler deploy --domain app.example.com
```

To add containers later, follow the steps above from the second domain on. The app keeps its name and secrets.

## How it works

- **The app stores nothing.** The GitHub tokens are in one encrypted cookie that scripts in the page can't read. Content only exists in GitHub, in your browser, and in the running copy of your site.
- **Your browser remembers the last five sites**: their settings, the front matter of their pages and the names of their files, not the texts. So a site shows right away, while the app asks GitHub what changed and reads only that. Signing out clears it.
- **Local recovery** is separate from that cache. “Saved on this device” means this browser has a copy of the edited page, including its fields and pending uploads. Reopen the repository with the same account and branch to restore or discard it. Saving the draft to GitHub, publishing or discarding removes that local copy. Signing out clears all local copies. Use **Save draft** to keep work across devices or protect it from browser storage being cleared.
- **Lists show small versions of photos,** made by Cloudflare Images. On its free plan, 5,000 photos a month cost nothing and after that the lists show the originals. A paid Images plan charges for more.
- **The running copy never gets a GitHub token.** It receives download links that work for a few minutes. What a script changes there only reaches GitHub when you choose to save it.
- **You decide who gets in,** with `ALLOWED_USERS`. The server checks it on every request.
- **GitHub decides on access.** Every request uses the signed-in person's own token, limited to repositories where the app is installed.
- **If GitHub says “Resource not accessible by integration” when saving a draft**, check that the GitHub App installation includes the repository containing the page (including a submodule if applicable). Saving needs **Contents: Read and write** and a user with write access. After changing app permissions, the installation owner must approve the update on GitHub.
- **Saving changes only what you changed.** Only the lines of an edited field are rewritten, so comments, order and quotes in the rest of the front matter stay. The text and new images go into the same commit.
- **Nobody's work is overwritten.** If someone else changed the file, edits to different fields are combined. For the same field, or the text, you choose.
- **Only content can be written.** The server accepts Markdown files, PNG, JPEG, GIF, WebP and AVIF images up to 8 MB, MP4 and WebM videos, sound files and PDFs up to 15 MB, and the data files named in the site's settings. It refuses everything else, such as workflows and scripts. `frontmatter.json` can only be changed under Site settings and Snippets.
- **Changing settings leaves the rest of the file alone.** Comments and order stay, and you see the changed lines before you save. The server refuses a change that adds a script or another command, because those run on the computers of everyone who works on the site. Add them in VS Code.
- **Astro's collections are read, not run.** The app parses `src/content.config.ts` and the local files it imports, and makes fields from the Zod schemas. What has no counterpart in a form is listed.
- **A draft is a branch.** "Save draft" puts the page and its new images on a branch of their own, `frontmatter-drafts/<page>-<code>`, in the repository the page is in. Everyone who can open the site sees it as "Unpublished changes". Publishing commits the page to the site's branch and removes the draft. Draft commits say `[skip ci]`, so a GitHub workflow that runs on every push doesn't deploy them. Some hosts make a preview of every branch and may ignore that.
- **Images go in the way your site wants.** Adding an image or video offers the snippets marked with `isMediaSnippet`, filled in with the caption the extension saved. As in the extension, `[[caption]]` is escaped for HTML and `[[&mediaUrl]]` is not.
- **New folders for images** are kept in your browser until the first upload, because Git has no empty folders.
- **Submodules work.** Changes are committed to the submodule's own repository, and the site's repository then points at that commit. The app needs access to both.
- **Variables for your site** (API keys and the like) are set under Site → Start settings. The server encrypts them and your browser keeps the result.

| Folder | What is in it |
| --- | --- |
| `src/core` | The Front Matter rules, without browser or server code: settings, content types, fields, dates, front matter edits, merging |
| `src/server`, `src/pages/api` | Sign-in and the GitHub calls |
| `src/ui` | The React app |
| `runner` | The working copy, the dev server and the scripts. Runs as a process on your computer or in a container |
| `scripts` | Starting the app locally |
| `test` | Unit tests, the browser tests and the fake GitHub |

## Checks

```sh
npm run check
npm run lint
npm test
npm run test:e2e              # needs Google Chrome
npm run test:e2e -- upload    # only scenarios with "upload" in their name
```

## Not supported yet

The plans are in [BACKLOG.md](BACKLOG.md).

- Changing titles and captions of images, renaming or merging tags, and renaming or moving pages.
- Changing settings in other files: `extends`, and `.frontmatter/config`. They are shown, but locked. The same goes for scripts, data files and taxonomies in `frontmatter.json`.
- Editing these field types: `block`, `json`, `file`, `dataFile`, `contentRelationship`, `customField`. They are shown, but locked.
- Editing fields in TOML or JSON front matter. The text can be edited.
- Settings extended from a URL, and `frontmatter.config.js`.
- Scripts that ask for Copilot (`promptCopilot`), and scripts that need Git history: the running copy has none.
- Page folders with `{{placeholders}}`, and Hexo post asset folders.
- More than 3000 content files, or content files over 1 MB: the rest is not listed.
- Choosing a branch in the hosted version. Adding `&branch=<name>` to the address works. The desktop app has a branch picker.
- Local recovery covers pages, not unsaved settings or data files.
