# Changelog

What changed for people who use the app. The part of a version becomes the notes of its release, and the app shows them with an update.

## [Unreleased]

- **Reviews, for teams on GitHub.** Let someone look at changes before they are online. The publish screen asks once whether you want that; yes counts for everyone who works on the site. What you send becomes a pull request, and the app shows whether it is approved, changes are asked for, or it is in.
  - **Reviews** in the sidebar shows what waits for you. Read what changed in each page, or how it reads, without changing your own folder. Then comment, ask for changes, approve, or merge it.
  - **On the site** runs your site with the changes of a review, in a copy on your computer. The app asks first, as it runs the code of the review, and shows which code files are different.
  - Opening and answering reviews from the app needs [GitHub's own tool](https://cli.github.com), signed in. Without it, the app sends the changes and gives you the link to finish on GitHub.
  - It also works when the content is in a repository of its own. Each repository gets its own review, the content goes in first, and then the app sets the site to use the new content.
  - Whether your site has reviews is under Site settings, Reviews.
  - A site that can't have reviews, such as one that is not on GitHub, says so next to the setting.
- **More to do with your media.** Each file has a menu, under its button or the other mouse button: view it in full, copy its path, show it in Finder, rename, crop, or delete it.
  - **Resize** an image to one of a few sizes, or a size you type. Your own list of sizes is under Site settings, Basics.
  - **Convert** an image to WebP, JPEG or PNG. The pages that show it, and its details, follow to the new file.
  - **Optimize** writes a JPEG or WebP image again with less detail, when that makes it smaller.
  - You see the new size before you save, can keep the original, and can do it for a whole selection.
- **Site settings** lists the sections of a long form under its name, and marks the one you are looking at.
- A setting that you turn off is left out of the settings file when off is what it is anyway, instead of written as `false`.
- **Test versions** can be installed directly: from the releases page, or with `brew install --cask estruyf/tap/front-matter@beta`. The app then keeps getting them, until you choose released versions in the preferences.
- When you undid something, or took away what you just typed, right while the page was being saved, that could be lost: it came back, or stayed in the file while it was gone from the screen. Redo could stop working too.
- The bottom of the sidebar no longer gets cut off when there are changes from others to bring in.

## [0.1.0] - 2026-12-30

The first version of Front Matter as an app of its own, for Macs with Apple silicon. You don't need VS Code for it.

- **Your site is a folder.** Open one, get one from GitHub, or start a new site. It reads the same `frontmatter.json` as the VS Code extension.
- **Write and manage pages.** Forms for the front matter, a Markdown editor with a preview, and a list and calendar of all pages.
- **See your own site next to the text.** The app starts your site's dev server for you.
- **Media, tags, snippets and site data** each have their own screen.
- **Publish with Git.** See what changed, leave out what has to wait, and combine a page that someone else changed too.
- **Your own AI tool** can suggest fields, change text and translate, such as Claude Code or GitHub Copilot CLI.
- **Feedback.** Report a problem or an idea from the app. You read it over and send it on GitHub.
- **Updates.** The app says when there is a new version, and installs it when you choose to.
