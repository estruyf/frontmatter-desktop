# Changelog

What changed for people who use the app. The part of a version becomes the notes of its release, and the app shows them with an update. A test version (beta) lists what is new since the version before it.

## [Unreleased]

## [0.2.0] - 2026-12-31

- When an answer to a review is not taken, such as when something was added since you opened it, the reason stays on the screen. It went away after a moment.

## [0.2.0-beta.3] - 2026-12-30

- **Setting up a site is easier.**
  - Every kind of field can be made in the form now, also blocks, another page, an entry of a data file and a file. Blocks have a screen of their own.
  - Drag fields to another place, duplicate them, copy them to another page type, or add a ready-made set.
  - Ask for a web address, a length or your own pattern in a field, with your own message.
  - Saving says in words what changes. The lines of the file are under Show details.
  - Images have their own place in the settings, with your list of sizes. All settings has names you can read, and hides what only VS Code uses.
  - When a folder with pages is not shown, the app offers to add it.
- **More kinds of fields.**
  - Long lists have a box to search in: choices, other pages and entries of a data file.
  - A choice can also allow something that is not in the list. What a writer types can be added to the list for next time.
  - Text with formatting in a field, kept as Markdown or HTML. `wysiwyg` from the VS Code extension works here now.
  - A web address: paste a link or find a page by its title, and open it with a button.
  - A color, with a picker.
  - A list of small groups, such as links or questions with answers, without making a block first. In VS Code you can sort such a list, but not fill it in.
- **Fields from the VS Code extension that were missing or only partly there.**
  - JSON fields with a `dataType` have the form of your data, for each record: add, sort, change and delete them. Before, you had to type JSON.
  - An entry of a data file can bring more than its key along (`dataFileAdditionalFields`).
  - In a list of texts you can change a text where it is, and sort them.
  - `encodeEmoji` works: you see the emoji, and the file has the code.
  - A slug with `editable: false` can't be typed, but its button still works. On other fields the setting no longer locks them, as in VS Code.
  - Fields that come from a block (`fieldCollection`) also show inside a group.
  - A new block starts with the defaults of its fields. A default can have `{{fm.name}}`, for another field of the page, and `{{date|yyyy}}`.
  - A field that is hidden by a change you make is emptied, as in VS Code. Change it back, and what was in it is there again.
  - The settings of a field also have: how a date is written, steps of a number, one value without a list, and whether capitals matter in a condition.
- **Links follow a page** that you rename or move. The check of a page shows which pages link to it.
- **Site check** in the sidebar looks at every page at once: broken links, missing images and descriptions, and empty fields.
- **Tables**: add, move, sort and remove rows and columns.
- **Raw** moved from above the text to the details of a page. It swaps the fields for the front matter as it is written in the file, with the text still next to it.
- **Check** has a title above what it found, by how much it matters, and warnings are amber instead of grey.
- Checkboxes and radio buttons have the look of the app, in light and dark.
- `frontMatter.validation.enabled` works here too: turned off, nothing is said about values that don't fit.
- When you write at the end of a page, the line you are on no longer goes behind the bar with the number of words.

## [0.2.0-beta.2] - 2026-12-30

- When you undid something, or took away what you just typed, right while the page was being saved, that could be lost: it came back, or stayed in the file while it was gone from the screen. Redo could stop working too.

## [0.2.0-beta.1] - 2026-12-30

- **Reviews, for teams on GitHub.** Let someone look at changes before they are online. The publish screen asks once whether you want that; yes counts for everyone who works on the site. What you send becomes a pull request, and the app shows whether it is approved, changes are asked for, or it is in.
  - **Reviews** in the sidebar shows what waits for you. Read what changed in each page, or how it reads, without changing your own folder. Then comment, ask for changes, approve, or merge it.
  - **On the site** runs your site with the changes of a review, in a copy on your computer. The app asks first, as it runs the code of the review, and shows which code files are different.
  - Opening and answering reviews from the app needs [GitHub's own tool](https://cli.github.com), signed in. Without it, the app sends the changes and gives you the link to finish on GitHub.
  - It also works when the content is in a repository of its own. Each repository gets its own review, the content goes in first, and then the app sets the site to use the new content.
  - Whether your site has reviews is under Site settings, Reviews.
  - A site that can't have reviews, such as one that is not on GitHub, says so next to the setting.
- **More to do with your media.** Each file has a menu, under its button or the other mouse button: view it in full, copy its path, show it in Finder, rename, crop, or delete it.
  - **Resize** an image to one of a few sizes, or a size you type. Your own list of sizes is in the site settings.
  - **Convert** an image to WebP, JPEG or PNG. The pages that show it, and its details, follow to the new file.
  - **Optimize** writes a JPEG or WebP image again with less detail, when that makes it smaller.
  - You see the new size before you save, can keep the original, and can do it for a whole selection.
- **Site settings** lists the sections of a long form under its name, and marks the one you are looking at.
- A setting that you turn off is left out of the settings file when off is what it is anyway, instead of written as `false`.
- **Test versions** can be installed directly: from the releases page, or with `brew install --cask estruyf/tap/front-matter@beta`. The app then keeps getting them, until you choose released versions in the preferences.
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
