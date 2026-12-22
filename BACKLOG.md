# Backlog

Not planned yet, most useful first.

## Before other people can use it

- **A limit per person** on running sites and hours.
- **Terms and a privacy page.**
- **A first run on real Cloudflare.** The production version has only run locally.

## Settings

- **Change settings that are in other files**: extended ones, and the parts in `.frontmatter/config`. Now only `frontmatter.json` itself can be changed.
- Data files, taxonomies and field groups in the settings editor.
- **`frontmatter.config.js`.** A site can build its settings with JavaScript, and those are skipped now, with a notice. The code can't run in the Worker. It can run in the site's own container, which is already where its scripts run: read the settings without it first, and offer to load the rest once the site is started. Remember the result per commit, so it isn't needed on every visit.
- Settings extended from a URL (`frontMatter.extends`).
- Page folders with `{{placeholders}}`, and Hexo post asset folders.

## Writing

- Fields that are locked now: `block`, `json`, `file`, `dataFile`, `contentRelationship`, `customField`.
- Rename or move a page.
- Edit the fields of pages with TOML or JSON front matter.
- Choose the branch in the app.
- A draft with an image that belongs in another repository than its page.
- Show a draft to someone else, for example as a pull request. That needs one more permission for the GitHub App.

## Media and tags

- Edit the title, alt text and caption of an image.
- Rename and merge tags.
- Play videos in Safari, which wants them in pieces.
