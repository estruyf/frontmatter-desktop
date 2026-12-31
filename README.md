<p align="center">
  <img src="public/icon.svg" alt="The Front Matter icon" width="112" height="112">
</p>

<h1 align="center">Front Matter for desktop</h1>

<p align="center">Write, preview and publish your Markdown site, in an app of its own.<br>For sites made with Astro, Hugo, Next.js and other static site generators.</p>

<p align="center">
  <a href="https://github.com/estruyf/frontmatter-desktop/releases/latest"><b>Download for Mac</b></a> · <code>brew install --cask estruyf/tap/front-matter</code> · <a href="https://frontmatter.codes">frontmatter.codes</a>
</p>

<p align="center">
  <a href="https://visitorbadge.io/status?path=https%3A%2F%2Fgithub.com%2Festruyf%2Ffrontmatter-desktop"><img src="https://api.visitorbadge.io/api/visitors?path=https%3A%2F%2Fgithub.com%2Festruyf%2Ffrontmatter-desktop&countColor=%23263759" height="25" alt="Visitors"></a>
</p>

![The pages of a web studio's blog in the app, as cards with a cover image, tags and status](docs/screenshots/pages.webp)

Front Matter is a CMS for sites whose pages are Markdown files. You open the folder of your site, and get a list of your pages, forms for their details, an editor and a publish button. You don't need a code editor, an account or a database: your content stays in the files you already have.

Do you use the [Front Matter extension for VS Code](https://github.com/estruyf/vscode-front-matter)? The app reads the same `frontmatter.json`, so you can use both on one site.

> [!NOTE]
> This is an early version. A save writes straight to the files of your site, so keep it in Git or try a copy first.

## What you can do

### Write next to the result

Fields such as the title, tags, dates and cover image are a form. Next to your text you see how it reads, or your own site with your own theme: the app starts its dev server for you.

![The editor, with a page on the left and its preview on the right](docs/screenshots/preview.webp)

### See what changes before it goes online

What you save stays on your computer. When you are ready, you see which pages changed and which words, and choose what to publish. The app does the commit and the push. When someone else changed the same page, you combine the two versions. On GitHub, a team can also have each change reviewed first.

![The publish screen, with one changed page and the added sentence marked in green](docs/screenshots/publish.webp)

### Plan your posts

Look back at what you published, and give a draft a day of its own.

![The calendar of one month, with published posts and a draft on their dates](docs/screenshots/calendar.webp)

### And also

- **Media**: upload, crop and rename images, write their alt text, and see which pages use them. Images can be made smaller, or a fixed size per field, when you add them.
- **Page check**: finds empty required fields, broken links and missing images, for one page or the whole site. Links follow when you rename a page.
- **History**: see every published version of a page, compare it with today, and go back to it.
- **Snippets and site data**: reuse blocks of text, and edit data files with a form.
- **Languages**: see which languages a page is in, and what is not translated yet.
- **Scripts**: run your custom scripts from the app.
- **AI, if you want it**: works with a tool you already have, such as Claude Code or GitHub Copilot CLI. You keep or undo each change to your text.

[What the app does, in detail](docs/features.md) has the rest.

## Install

You need a Mac with Apple silicon and macOS 13 or later.

- **Download**: get the `.dmg` from the [latest release](https://github.com/estruyf/frontmatter-desktop/releases/latest), open it, and drag **Front Matter** to **Applications**.
- **Homebrew**:

  ```sh
  brew install --cask estruyf/tap/front-matter
  ```

Releases are signed, and checked by Apple.

### Test versions

These come before a release, so you can try what is next. They can have mistakes, so keep your site in Git.

- **You have the app already**: choose **Test versions too** under **App preferences → Updates**. The app then offers them as an update.
- **You don't have it yet**: get the `.dmg` of the newest version marked **Pre-release** on the [releases page](https://github.com/estruyf/frontmatter-desktop/releases), or use Homebrew:

  ```sh
  brew install --cask estruyf/tap/front-matter@beta
  ```

  The app then keeps getting test versions, and each release too. To go back, choose **Released versions** in the same place: you keep the version you have until a newer one is released. With Homebrew, `front-matter` and `front-matter@beta` can't be installed at the same time.

To publish you need [Git](https://git-scm.com), and to see your own site you need [Node.js](https://nodejs.org) or whatever your site is built with. The first time, the app looks for Git and Node.js, and helps you get what is missing.

## Get started

1. Open the app and choose **Open a folder**, **Get a site from GitHub** or **Start a new site**.
1. Does the site have no `frontmatter.json` yet? The app looks at the folder and fills in the settings for you to check.
1. Choose a page and write. Pages save themselves; you can turn that off under **App preferences**.
1. Publish when you are ready.

## Updates

The app looks for a new version when it starts and every few hours, and tells you in the corner of the window. It only downloads and installs it when you choose to. To look yourself, use **Front Matter → Check for Updates…** in the menu bar, or **check now** under the version on the first screen. Under **App preferences → Updates** you can turn the checks off, or get test versions too.

`brew upgrade` skips the app, because it updates itself.

## Your content and your computer

- You work on your own computer, in the folder of your site. Publishing sends it to your own Git repository, with the sign-in Git already has.
- Showing your site and running scripts runs the code of that site. Only do that for sites you trust.
- Once a day the app adds one to a counter at [visitorbadge.io](https://visitorbadge.io), to know how many people use it. Only the version of the app is sent along, nothing about you or your sites. That service does see your IP address, as every website does. Turn it off under **App preferences**.
- If you use an AI tool, the text you ask about goes to the company behind that tool.

## Not supported yet

- Windows, Linux and Macs with an Intel processor.
- Editing fields in TOML or JSON front matter. You can change it by hand: TOML under **Raw** in the details, and JSON in the text.
- Scripts that ask for Copilot (`promptCopilot`).
- Page folders with `{{placeholders}}`, and Hexo post asset folders.
- Content files over 1 MB: they are not listed.
- Local recovery covers pages, not unsaved settings or data files.

The plans are in [BACKLOG.md](BACKLOG.md), and [PARITY.md](PARITY.md) compares the app with the VS Code extension.

## Feedback

Something not working, or missing? Choose **Help → Give Feedback…** in the menu bar, or the button at the bottom of the sidebar. It opens an [issue](https://github.com/estruyf/frontmatter-desktop/issues) on GitHub with your text and version filled in, for you to read over and send.

To work on the app yourself, see [Working on the app](docs/development.md). What changed in each version is in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
