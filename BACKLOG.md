# Backlog

Not planned yet, most useful first. [PARITY.md](PARITY.md) has the full comparison with the VS Code extension.

## Before other people can use it

- **A first notarized release.** Signing and updating work; notarizing and the release workflow have not run yet.
- **Git in the app.** Now it checks for Git and helps to install it.
- **Windows and Linux.** The runner uses `sh -c` and Unix process groups.

## Settings

- Change settings in `.frontmatter/config`. They are read, but not edited.
- Editors for the settings that are JSON now, such as modes and placeholders.
- Page folders with `{{placeholders}}`, and Hexo post asset folders.

## Writing

- Edit the fields of pages with TOML or JSON front matter.
- Rich text in fields.
- `promptCopilot` for scripts.
- Reviews: run the site with the changes of someone else, in a separate copy.
- Reviews: comment on one line or paragraph.
- Reviews for a site with its content in a repository of its own.

## Pages and media

- See changes in the folder at once. Now it is read again when the window gets the focus or a page is opened.
- Small versions of images in lists.
- Group the list of pages, and show it as a tree of folders.
