# Parity with the VS Code extension, as a desktop app

What the Front Matter CMS extension (v10.14.0, commit `1caab4a4`) can do, what this app can do (commit `5ae932b`), and what has to be built to close the gap in an Electron app that opens a local folder. It also covers the AI integration and the chat beside the page.

Everything here comes from reading both codebases. Nothing was run. Extension quirks are marked as such: they were inferred from the code and not reproduced.

> This plan was written when there was also a hosted version, on Cloudflare and GitHub. That one is gone since December 2026, and so are `src/server` and the parts of `runner` that belonged to it. What is said about it below is history. The tables compare with the start of the desktop app; “Built so far” says what was added since.

## Summary

- **The gap is large but mostly rebuild, not invention.** This app recognises 41 of the extension's 98 settings and edits 16 of its 22 field types. The rules behind the missing parts are mostly plain logic in the extension that can be ported into `src/core`.
- **What has to be invented is the shell.** The extension borrows its text editor, prompts, notifications, problems list, terminal, file watchers, Git branch picker, secret storage, command palette and AI from VS Code. The app needs its own version of each.
- **The existing seam holds.** The UI reaches storage almost only through `src/ui/api.ts`, and `src/core` imports no browser or server API. A local-folder backend can sit behind the same functions.
- **The runner must not be pointed at a real folder as it is.** `Workspace.download()` deletes every tracked and untracked file and then `.git` before unpacking (`runner/server.mjs:122-128`). It needs an in-place mode first.
- **AI is feasible with the CLIs people already have.** Claude Code, GitHub Copilot CLI and Gemini CLI all run headless. The extension's AI surface is small: four prompts and one script hook.

## Who it is for

Bloggers who do not want VS Code and just want to manage their content. That sets four rules:

- **No terminal.** Sign in to GitHub, clone the site and publish from inside the app, with Git shipped in the app.
- **Git reads as "Save" and "Publish".** Branches, commit messages and submodules stay available, out of the way.
- **Preview is optional.** Running the site needs its toolchain. The app works fully without it.
- **Nothing needs a JSON file.** Every setting is editable in the app. See "Settings panel".

## Decisions taken

| Question | Decision |
| --- | --- |
| AI | Through the CLI the person already has, driven over the Agent Client Protocol (ACP), as Seshboard does. No API keys in the app |
| Settings | A full settings panel: every setting, and content types, page folders, snippets, data files, scripts and the rest |
| Extensibility | Supported as in the extension: custom fields, panel views and card renderers from `extensibility.scripts` |
| Test site | The author's own blog. See "The test site" |

## What the app has to provide itself

Each row is something the extension gets from VS Code.

| VS Code gives the extension | The app needs |
| --- | --- |
| Text editor, selections, edits, save events | The CodeMirror editor that exists, plus a raw-file mode, save hooks, and "the open page" as shared state |
| Side panel webview | A panel beside the editor: the form that exists, plus SEO, content health, actions, Git, recent files, custom views |
| Dashboard webview | The dashboards that exist, extended (see the tables below) |
| Quick pick, input box, open dialog | One prompt service: pick from a list, ask for text, confirm, pick a folder. Scripts, creation, taxonomy and Git all use it |
| Notifications, progress | Toasts with actions, and a progress indicator for long jobs |
| Problems list (diagnostics) | A problems list for the open page: required fields, SEO lengths, schema errors, parse errors, each jumping to its field or line |
| File system watcher | A watcher on content, media, data and settings folders, so changes made outside the app show up |
| `onWillSave` | A save pipeline with steps: auto-update the modified date, validate, write |
| Terminal | A child process for the site's dev server and for scripts, killed when the app quits. The runner already does this |
| Git extension API | Git through the `git` binary: branch name from `.git/HEAD`, a branch picker, sync |
| Secret storage | The OS keychain, through Electron's `safeStorage`, for translation keys |
| `vscode.lm` and Copilot Chat | The AI provider layer described below |
| Commands, keybindings, menus | A command registry with a palette, shortcuts and the app menu, so every action has one name and one handler |
| URI handler | A custom protocol (`frontmatter://`) |
| Workspace and global state | A per-project and a per-user store for view choices, caches and the last opened project |
| Webview messages (about 120 named commands) | The same `/api/*` routes the hosted app has, answered by a server inside the app that only this computer can reach (see “Shape of the app”). The extension lets a webview run any command by name; do not copy that |

### Shape of the app

- **Main process:** owns the project folder. File reads and writes, the watcher, Git, the dev server, scripts, AI processes, the keychain.
- **Window:** the React UI from `src/ui`, talking through the same functions `src/ui/api.ts` exposes today to a small server in the app (`src/local/server.ts`). It listens on 127.0.0.1 only, on a port chosen at start; a key made at every launch is traded for a cookie, requests with another Host name or from another site are refused, and the window has no access to Node. One interface for both backends, and the browser tests can drive the desktop backend without Electron.
- **`src/core`:** unchanged in role. All Front Matter rules go here, so the hosted version keeps getting them.
- **Two backends, one UI.** GitHub (today's `src/server`) and local folder (new). The assembly logic in `openSite` and `loadSite` (`src/server/github.ts:182-267`) and `readSettingsInfo` mixes rules with GitHub calls and has to be split so both can use it.

Local mode changes three concepts:

| Hosted today | Local folder |
| --- | --- |
| A blob SHA identifies a version, for conflict checks | A Git blob hash of the file's content fits the same slot |
| A draft is a branch | Saving writes the file. The draft is the working copy |
| Publish is a commit through the API | Publish is Git sync: pull, commit, push, as the extension does |

## Feature comparison

**Have** means it works here as in the extension. **Partly** names what is missing. **Missing** means nothing exists.

### Configuration

| Feature | Here | To build |
| --- | --- | --- |
| `frontmatter.json`, JSONC, comments kept on write | Have | |
| `frontMatter.extends` | Partly | Only local files, one level. Add nested extends and URLs (10-minute cache) |
| Split files in `.frontmatter/config/**` | Partly | Nine array settings and snippets. The extension maps any folder path to a setting |
| `frontmatter.config.js` (`config.dynamicFilePath`) | Missing | Runs the site's code, so it belongs behind the trust prompt |
| Projects in one repository (`frontMatter.projects`) | Missing | Project switcher and per-project overrides |
| `.vscode/settings.json` layer and "promote settings" | Missing | Decision needed, see the end |
| Refusing to write a setting that comes from an extended or split file | Partly | The settings editor shows them locked. Keep that rule for every write |
| Settings editor | Have, and broader than the extension's | Add field groups, taxonomies, data files, scripts, slug settings, draft choices, i18n |
| Setup for a new project, framework detection (9 frameworks) | Have. Also reads the site's address, and Hugo's content folder, links and archetypes. In the desktop app an AI tool can suggest page types, fields and folders, here and under Site settings | Starter templates from `frontmatter.github.io/templates`, Jekyll and Hexo folder registration, import of tags from content |
| Astro content collections | Have, by parsing | The extension runs a script in the project. Parsing is safer; keep it |
| Modes (`global.modes`, 14 feature flags) | Missing | Mode switcher. Every panel section and dashboard tab checks a flag |
| `.frontmatter/database/*.json` | Partly | `taxonomyDb` and `mediaDb` are read, never written. `pinnedItemsDb` is not read. Write all three in the extension's format: 2-space indent, sorted keys, trailing newline |
| Notification levels, logging, diagnostics report, cache clear | Missing | Small |
| UI languages | Missing | The extension ships English, Chinese, Japanese, German, French and Italian strings |

### Front matter and fields

| Feature | Here | To build |
| --- | --- | --- |
| YAML fields | Have, with line-level edits that keep comments and order | Better than the extension, which drops YAML comments |
| TOML fields | Partly | Shown, not editable |
| JSON front matter | Missing | No fields are shown |
| `frontMatterType`, `noPropertyValueQuotes` | Missing | |
| Field types `string`, `number`, `datetime`, `boolean`, `draft`, `image`, `choice`, `tags`, `categories`, `taxonomy`, `list`, `slug`, `fields`, `divider`, `heading` | Have | |
| `fieldCollection` | Have | At every depth |
| `block` | Have | Add, edit, delete, drag. The blocks themselves are made under Site settings → Blocks |
| `json` | Have | Records with the form of a type in `data.types`, one or several (`dataType`). Without one, or for a value that is no list of records: JSON as text |
| `file` | Have | By its path or with the file picker, filtered by `fileExtensions` |
| `dataFile` | Have | With `dataFileKey`, `dataFileValue` and `dataFileAdditionalFields`. What was chosen before is not renewed when the data changes |
| `contentRelationship` | Have | By page type, value is path or slug, same-language option |
| `customField` | Have | Drawn by a script of the site, and a box for a text without it |
| `wysiwyg` on strings | Have | Markdown and HTML. HTML that the editor doesn't know stays as it is, and HTML that would change is shown as it is written |
| `when` conditions | Have | A field that a change hides is emptied. The extension empties every hidden field at any change; here one that was hidden already is left alone |
| `required` | Partly | Warns on publish. Add the problems list entry |
| Field `actions` (a script button on a field) | Partly | At fields at the top of the page. The extension also shows them inside groups. Set up as JSON, under All settings |
| `searchable` | Have | A choice with more than 10 options, a page and a data entry always have a box to search in |
| `encodeEmoji`, `editable` on slug, `translate` | Have | The writer sees the emoji, and the file has the code |
| Defaults with `{{fm.x}}`, `{{date\|…}}` and custom placeholders | Have | The extension also shows the default of a field that a page doesn't have; here the Check tab offers to fill it in |
| Custom placeholders (`content.placeholders`, value or script) | Partly | In defaults of a new page; texts also in file names and preview paths. A script runs once the folder is trusted. Not in commit messages |
| Content type mismatch hint: create a type from this page, add missing fields, change type | Have. The Check tab says which values do not fit and offers the likely right one, which fields are not on the page, and which have no field; those can be added to the page type, and the type can be changed | Making a new type from one page is under Site settings |
| Fields only this app has | Have | On types the extension knows: `format` (`url` or `color`) on a text, `freeform` on a choice, and a `block` with `fields` of its own and no `fieldGroup`: a list of groups. In VS Code these are a plain text, a choice, and a list that can be sorted but not filled in |
| Checking the values of fields (`validation.enabled`) | Have | Told at the field and in the check. Also a pattern, a length and a message of your own per field (`validation`), which only this app reads |
| `clearEmpty`, `commaSeparatedFields`, `singleValueAsString`, `taxonomyLimit` | Have | |

### Side panel

| Feature | Here | To build |
| --- | --- | --- |
| Metadata form | Have | |
| SEO: title and description length | Have | |
| SEO: slug length, word count against target, counts of headings, paragraphs, links, images | Missing | `seoSlugLength`, `seoContentLengh`, `site.baseURL` |
| SEO keywords: six checks per keyword and density | Missing | Writes the `keywords` field |
| Content health: readability, sentence and word length, freshness, broken internal and external links | Missing | Four `contentHealth.*` settings. Clicking a link jumps to it in the text |
| Actions: slug, smart rename, preview, open on website, start and stop server, create content, scripts | Partly | Slug, preview, server and scripts exist. Add smart rename, `alignFilename`, `panel.actions.disabled` |
| Git: branch, commit message, sync, fetch | Missing | See Git below |
| Recently modified, per folder | Partly | "Pick up where you left off" lists four pages |
| Global settings section | Partly | The same four values are in the settings editor |
| Custom panel view from an extensibility script | Missing | |
| Writing settings, centred layout | Partly | Focus mode exists |
| Tag picker: add an unknown tag to the site's list | Missing | Needs writes to `taxonomyDb.json` |
| Panel with no page open | Missing | Actions, recent files and Git still apply |

### Content dashboard

| Feature | Here | To build |
| --- | --- | --- |
| Cards and list | Have | |
| Structure view (folder tree, create here) | Missing | |
| Card configuration (`dashboard.content.card.fields.*`, `cardTags`) | Have, with a settings screen and a live example | Also buttons on the card for the site's scripts, in `dashboard.content.card.scripts`, which only this app reads |
| Card renderers from extensibility scripts | Have, in the desktop app | Added and written under Site settings → Cards |
| Search | Partly | Title, description, path and tags. The extension also searches the body, fuzzily |
| Status tabs, scheduled, choice draft field | Have | |
| Filters: folder, tags, categories | Partly | One combined tag filter, and the site's own from `content.filters`. A language filter also finds what is not translated yet |
| Sorting | Partly | Newest, oldest, title. Add last modified, file name, custom `content.sorting`, defaults |
| Grouping (year, draft, custom) | Missing | |
| Pagination setting | Partly | Fixed at 24 or 50 |
| Opening defaults (`dashboard.content.defaults`) | Missing | |
| Pinned pages, shared through `pinnedItemsDb.json` | Have | In a section of their own above the list, as in the extension. In the desktop app |
| Per-page actions: rename, smart rename, move, delete, open on website, scripts, translations | Have | A menu on every card and row. Rename, move and delete only in the desktop app. A translation is made by the AI tool, or starts as a copy or empty |
| Multi-select: delete, run a script | Have | In the desktop app |
| Insights tab | Have | Posts per year and month, top tags, drafts, days since the last post |
| Light and dark theme, font size of the editor | Have | App preferences, for this computer: colors, text size, pages that save themselves, the site to start with, and what is on the computer |
| `frontmatter.json` opened as text | Have | Site settings → JSON, for every settings file of the site |
| Several pages open in editor tabs, one next to the other | Have | Tabs above the page (from the second one), and "Open beside" to read a second page |
| Live refresh when files change | Missing | The watcher |

### Creating content

| Feature | Here | To build |
| --- | --- | --- |
| By content type, page bundles, file prefix, slug template | Have | |
| Templates (`templates.enabled`, `templates.folder`), create a template from a page | Have, and a content type's own `template` | Shown unless `templates.enabled` is `false`. A template is changed by making it again from a page |
| Sub-content (`allowAsSubContent`, `isSubContent`) | Have. New page asks inside which page, from the folders that have pages | |
| `postScript` after creation | Have, once the folder is trusted | |
| AI title suggestions | Missing | See AI below |
| Page folders with wildcards or `{{placeholders}}`, creation in them | Missing | Skipped with a notice today |
| Register and unregister a folder, missing-folder notice | Partly | Through the settings editor |
| Any file type in `supportedFileTypes` | Partly | Limited to md, mdx, markdown |
| Inverted draft field on a new page | Defect | See "Defects found here" |

### Multilingual

| Feature | Here | To build |
| --- | --- | --- |
| Locales as folders | Have | Made under Site settings → Languages, shared or for one folder. Languages a site already has are filled in |
| Translation links between pages, create or open a translation | Have | Matched by mirrored path. Renaming or moving a page takes its translations along |
| Machine translation with DeepL or Azure Translator | Other | The AI tool on the computer translates instead, without keys. Only in the desktop app |
| Language filter, locale label on cards, `{{locale}}` in prefixes | Have | Also `{{locale \| ignore:en}}` |

### Media

| Feature | Here | To build |
| --- | --- | --- |
| Browse, search, upload, create folder, delete, dimensions, copy path, video | Have | |
| Edit title, alt and caption | Missing | Writes `mediaDb.json` |
| Media content types (`media.contentTypes`) with custom fields | Have, with a settings screen, and as blanks in media snippets | Changing details is only in the desktop app |
| Rename a file, rename and delete a folder, metadata follows | Missing | |
| Remap metadata of a file that moved outside the app | Missing | |
| Audio and PDF | Have | Listed, uploaded, renamed, moved, linked from a page. A PDF opens in the computer's own program |
| `media.supportedMimeTypes`, other kinds of files | Missing | Fixed list: images, videos, audio and PDF |
| Sorting (modified, name, size, caption, alt) | Missing | |
| A template that new pages start with | Have. Not in the extension | `templates.default`, which only this app reads |
| Smaller images and WebP when adding one | Have. Not in the extension | `media.optimize`, which only this app reads |
| Menu on a media file: view, copy path, show in Finder, delete | Have | |
| Resize, convert and optimize an image, also several at once | Have. In the extension only with your own scripts | `media.sizes`, which only this app reads |
| A fixed size per image field, such as 1200 × 630 | Have. Not in the extension | `imageSize: { width, height }` of the field, which only this app reads |
| Paste behaviour (`pasteBehavior`, `pasteFolder`, `pasteFileName`) | Partly | Paste and drop work; the three settings are not read |
| Insert with path rules (page bundle, `publicFolder.relative`, Hexo) | Have | Add AsciiDoc markup |
| Media snippets | Have | |
| Reveal in Finder or Explorer | Have | Also for pages and the folder of the site, next to a terminal in it |
| Media scripts (file and folder) | Have | |

### Snippets

| Feature | Here | To build |
| --- | --- | --- |
| List, fill in, insert, media snippets, custom delimiters | Have | |
| Create and edit | Have, on the Snippets screen: with buttons and a preview, or from the text selected in a page | |
| Wrapper comments and editing an inserted snippet again | Have. A snippet is recognised by its text; the comments are only added when that is not possible, or when `snippets.wrapper.enabled` is `true` | |
| Field types beyond text and choice, placeholders in defaults | Missing | |
| Snippets in split config files | Have. Deleting one is deleting its file | |

### Data

| Feature | Here | To build |
| --- | --- | --- |
| JSON and YAML files, list or single entry, add, delete, reorder | Have | YAML comments are kept here; the extension loses them |
| Make a data file and its fields without writing a schema: groups, lists, dates, links, images, a form for a file that is there, renaming a field with its values | Desktop app | Not possible in the extension. The hosted app refuses it, because settings can name any file |
| Schema features: `$ref`, `anyOf`/`allOf`/`oneOf`, date-time, checkboxes, validation errors | Partly | |
| Data folders: nested listing, create a file (`enableFileCreation`) | Partly | Direct children only, no creation |
| Drag to reorder, open the raw file | Missing | |
| Unsaved edits are dropped when switching dashboard | Defect | See "Defects found here" |

### Taxonomy

| Feature | Here | To build |
| --- | --- | --- |
| List with counts, unmapped marker, click through | Have | |
| Create, add unmapped, rename, merge, delete | Have, in the desktop app | |
| Move to another taxonomy | Missing | Rewrites every content file |
| Tagging view (assign a value to many pages) | Missing | |
| Import from existing content | Missing | |
| Custom taxonomies | Have, in the desktop app: made on the Tags screen, with a field in the page types | Renaming or deleting one |

### Scripts and extensibility

| Feature | Here | To build |
| --- | --- | --- |
| Content, media file and media folder scripts, questions, front matter updates | Have | |
| `output` and `outputType` (notification or a document) | Missing | |
| `environments` per OS | Defect | Only the `linux` entry is used, also on a Mac |
| `contentTypes` filter on bulk and media scripts | Missing | |
| `fmAction`: `open`, `deleteMedia` | Have | |
| `fmAction`: `fieldAction`, `promptCopilot` (`copyMediaMetadata` and `copyMediaMetadataAndDelete` work in the desktop app) | Missing | `promptCopilot` is the AI hook |
| Scripts without starting the site | Missing | Local mode can run them directly in the folder |
| Git history for scripts | Missing | Free in local mode |
| UI extensibility (`extensibility.scripts`, `window.fmExternal`): custom fields, panel view, card renderers | Missing | See "Extensibility" |

### Git

| Feature | Here | To build |
| --- | --- | --- |
| Commit on publish, conflict merging per field | Have, GitHub only | The merge rules in `src/core/rebase.ts` carry over |
| Sync (pull, add, commit, push), fetch | Missing | |
| Commit message with placeholders, `requiresCommitMessage`, `disableOnBranches` | Missing | |
| Submodules: pull, push, branch, folder | Partly | Hosted mode commits into submodules through the API |
| Branch name and branch picker | Have, in the desktop app | Switch, make one, take changes along or keep them as a version. No merging of one branch into another yet |
| Uncommitted changes and pull conflicts | Have. A screen puts the two versions together, per field and per part of the text | Needs Git 2.38 or later |

### Preview and local server

| Feature | Here | To build |
| --- | --- | --- |
| Preview path rules, placeholders, trailing slash | Have | Check precedence: content type over folder over global |
| Run the site and show it beside the text, with unsaved edits | Have | Better than the extension. Needs the in-place runner mode |
| `preview.host` for a server you start yourself | Missing | Editable under All settings, marked as only for VS Code |
| Open on website | Have | |

### Writing

| Feature | Here | To build |
| --- | --- | --- |
| Headings 1-4, bold, italic, link, bullet list, quote, inline code | Have | |
| Ordered and task lists, strikethrough, code block, headings 5-6 | Missing | Small |
| AsciiDoc markers for `.adoc` | Missing | |
| Raw file editing with front matter fold, highlight and hide | Missing | The form replaces it for most people. Needed for parity and for broken front matter |
| Hugo shortcode highlighting | Missing | A CodeMirror grammar |
| Editor views: standard, focus, writing preview and site preview | Have | The writing preview scrolls along with the text, focus has a typewriter mode, and the site can be shown at phone width. Not in the extension |
| Outline, reading time, link dialog with page search | Have | Not in the extension |
| Local recovery of unsaved work | Have | Not in the extension |

## Not worth copying

Found in the extension's code. None was reproduced in a running extension.

- **Dead code:** the Publish button component, the sponsor AI calls from the panel, and the docs chatbot (nothing opens it).
- **Tracking pixels** loaded in every webview.
- **Move to folder** compares folder titles with paths, so it likely fails unless they are equal.
- **macOS script overrides** never match: the code checks `osx`, the schema says `macos`.
- **Taxonomy move** can drop a value when the target taxonomy has no field in a content type.
- **Uploads** silently overwrite a file with the same name.
- **Snippet re-edit** breaks on values with an apostrophe.
- **`copilot.enabled`** does not hide the AI buttons; only the presence of the Copilot extension does.

## Defects found here

Seen while comparing. The first three were checked in the code.

1. **A new page ignores `draftField.invert`.** `src/core/create.ts:128` writes `true` for the draft field. With an inverted field such as `published`, a new page starts published.
2. **Scripts use only the `linux` environment override** (`src/core/config.ts:214`), also when the runner is on a Mac. Local mode has to pick by the real OS.
3. **The runner wipes its folder before a download** (`runner/server.mjs:122-128`). Correct for a throwaway copy, destructive for a real project.
4. `copyMediaMetadataAndDelete` lost the metadata. Fixed in the desktop app, where it is copied first; the hosted app says that it is not copied.
5. **Unsaved data edits are dropped without a warning** when switching to another dashboard. Reported by a reader, not rechecked.

## Settings panel

The extension edits about ten settings in its interface and leaves the rest to hand-written JSON. This app already goes further (content types, fields, folders, snippets, general). The target is everything.

- **Generated from the schema.** The extension's `package.json` describes all 98 settings with type, default, choices and description. Simple settings (text, number, switch, choice, list of text) get their control from that, so a new setting in the extension shows up without new interface code.
- **Hand-built editors for the structured ones:** content types and fields (exist), page folders (exist), snippets (exist), field groups, data files, folders and types, scripts, placeholders, modes, taxonomies, media content types, custom sorting, filters and grouping, locales (exist), projects, Git, draft field.
- **Grouped by what a blogger does**, not by key name: Site, Content, Writing, Media, Publishing, Preview, AI, Advanced. With search over titles and descriptions.
- **Writes go back to the file the setting came from.** The test site keeps its content types, folders, scripts, snippets and data files in six extended files, so "only `frontmatter.json` is editable" would lock almost everything. Each value has to remember its origin: `frontmatter.json`, an extended file, or a file in `.frontmatter/config`. The extension refuses these writes; this app should not.
- **Computed values are shown, not edited.** What `frontmatter.config.js` changes is marked as coming from there, with the value before it.
- **Unknown keys survive.** The test site has two keys the extension no longer knows (`sponsors.ai.enabled`, `dashboard.contentTags`). They are kept and listed.
- **The diff before saving stays**, as today.
- **Adding a script.** Hosted mode refuses a settings change that adds a script or command, because it would run on other people's computers. In local mode it is the person's own machine, so the editor allows it.

## Extensibility

The contract is plain web code, so it ports as it is:

- A site lists scripts in `frontMatter.extensibility.scripts`, as a path in the project or an `https` address. Each loads as a module.
- The script calls `registerCardImage`, `registerCardFooter`, `registerCardTitle`, `registerCardDescription`, `registerCardTags`, `registerCardDate`, `registerCardStatus`, `registerPanelView` and `registerCustomField` from `@frontmatter/extensibility`. Those fill `window.fmExternal`.
- The app asks `window.fmExternal` for HTML: per card with `(filePath, pageData)`, for the panel with the page's front matter, for a custom field with `(value, onChange)`. No answer means the default rendering.

What the test site's script needs, and so what the app must provide:

| The script does | The app needs |
| --- | --- |
| Imports Lit, date-fns and the extensibility package from CDNs | Network access for the page that hosts the script |
| Defines custom elements and returns HTML that uses them | The HTML has to render in the same page as the script. A separate frame per card would not see the elements |
| Calls its own API and GitHub | The same network access |
| Styles with VS Code's CSS variables (`--vscode-input-background`, `--vscode-font-family`) | The same variable names, mapped to the app's theme |
| Reads page data by the extension's names (`slug`, `fmFilePath`, `fmPreviewImage`, …) | The same page object as the extension sends |

**Where it runs.** In local mode, in the app's own window, after the "trust this folder" step. The site's scripts already run on the machine with the person's full rights, so a frame around its interface code adds no protection there. The hosted version is different: site code must never share a page with the session, so there it needs a frame on another origin, or stays off.

Also part of this: the `customField` field type (the test site's post type has one), and the developer bar with reload that `enableDevelopmentMode` turns on.

## The test site

`~/Developer/websites/web-eliostruyf-astro` uses most of what is missing here, which makes it a good definition of done.

| The site has | Works here today |
| --- | --- |
| Content, media, settings, data and templates inside `.frontmatter`, which is a Git submodule (`blog-content`); `public` is a link into it | Hosted mode handles submodules. Local mode has to commit and push in the submodule first, then in the site |
| `git.submodule.push`, `pull`, `branch`, `folder` | Not read |
| Six extended settings files | Read, one level. Not editable |
| `frontmatter.config.js` that changes `preview.host` | Notice only |
| An extensibility script: card footer, panel view, two custom fields | Missing |
| Field actions on title, preview and tags, as scripts | Have |
| A custom placeholder `{{ogImage}}` from a script, used as the default preview image | Have, once the folder is trusted |
| Eleven scripts: content, media file, media folder | Mostly. Their `command` is a path such as `~/.nvm/versions/node/v18.20.5/bin/node`, so `~` has to be expanded and the path used as given |
| A mode ("minimal") | Missing |
| A custom filter on `fmContentType`, two custom sort orders | Have |
| A custom taxonomy | Have, in the desktop app |
| Content health with external link checks and a readability minimum of 65 | Missing |
| `panel.actions.disabled`, `snippets.wrapper.enabled: false`, `quoteStringValues`, slug prefix and suffix `/` | The last two work |
| Data files and a data folder, with `[[workspace]]` paths | Mostly |

## AI

### What the extension does today

All of it goes through `vscode.lm` with a Copilot model (`src/services/Copilot.ts`).

| Where | Sent | Returned |
| --- | --- | --- |
| Title, when creating a page and on the title field | The text typed | A few titles within the SEO title length, to pick from |
| Description field | Title and the page text | One description within the SEO description length |
| Tags and categories | Title, description, text, the known values | Up to five values, existing ones preferred |
| Scripts (`fmAction: promptCopilot`) | The script's prompt | Text, passed back to the script as `promptResponse=` |
| Content health: long sentences, complex words | The file, attached to a Copilot Chat | A chat session that edits the file |

There is no chat inside the extension. The readability buttons hand over to Copilot Chat.

### Providers

The person picks the AI tool they already use, in preferences. The app starts it and talks to it over the Agent Client Protocol (ACP). It stores no API key and has no account of its own: each tool uses the sign-in it already has.

Checked on this machine, from each tool's `--help`. No prompt was sent through any of them.

| Tool | Version here | ACP |
| --- | --- | --- |
| GitHub Copilot CLI | 1.0.129 | `copilot --acp` |
| Gemini CLI | 0.46.0 | `gemini --acp` |
| Google Antigravity | not checked here | `agy acp`, which Seshboard already drives |
| Claude Code | 2.1.358 | No ACP option in its `--help`. It has a driver of its own, which runs the installed `claude -p` once per message. The ACP adapter and the Agent SDK are not used: Anthropic's terms don't let another product offer Claude logins through the SDK |

**Reuse from Seshboard.** `packages/engine/src/providers/acp/acpConnection.ts` and `acpTypes.ts` (about 560 lines, plain Node, no Electron imports) already do the hard part: start the process, JSON-RPC over stdio, `initialize`, restart after a crash, stop when idle, and typed session updates and permission requests. Copy them, or move them to a package both apps use.

**What the app adds on top:**

- **Preferences → AI:** the tools found on the machine, whether each is signed in (a session opened and closed at once, as Seshboard's probe does), and the models and modes the tool reports from `session/new`. One tool is the default; suggestions and chat can each use another.
- **Not installed or not signed in:** say so, with the tool's own install or sign-in step. The app never asks for a key.
- **Finding the tool.** A desktop app does not inherit the shell's `PATH`. Resolve it once through the person's login shell.
- **A team switch.** `frontMatter.copilot.enabled: false` turns AI off for a site. `frontMatter.copilot.family` no longer applies; the model is the person's choice.
- **Privacy.** Page text goes to the tool's provider. Name it, the first time and in preferences.

**One protocol, two uses:**

- **Suggestions:** a short session that asks for an answer in a fixed JSON shape, with every permission request refused, then closed. This replaces the extension's parsing of quoted lines.
- **Chat:** a session kept open per page, with streamed text, tool calls and proposed changes.

A caution from Seshboard's notes: `agy acp` has no way to turn tools off, and its reading tools run without asking. So refusing permission requests does not make every tool read-only. Check this per tool before relying on it for suggestions.

### Suggestions

The same four places as the extension, plus what becomes cheap once the layer exists:

- Title (on creation and on the field), description, tags, categories.
- `promptCopilot` in scripts, so existing scripts keep working with any provider.
- New: custom taxonomies, keywords, alt text for an image, translation of a page as a third option next to DeepL and Azure.

Show each suggestion as a choice, never as a silent overwrite. The extension replaces the description and merges tags without asking.

### Chat beside the page

A third tab next to Fields and Site, tied to the open page.

- **What it knows:** the page's front matter and text, its content type and fields, the site's tags and categories. More pages only when asked.
- **How it changes things:** ACP lets the client offer its own file system (`fs.readTextFile`, `fs.writeTextFile` in `initialize`). Seshboard turns both off, because there the agent works on the folder itself. Here they should be on: a read of the open page returns the editor's text, saved or not, and a write comes to the app, which shows it as a diff to accept or reject, in whole or per change. Accepted changes become ordinary unsaved edits, so undo, recovery and the live preview keep working.
- **Why not let it edit the file on disk:** the editor holds text that is not saved yet. A tool writing the file would work on an older version and collide with it.
- **Not every tool will use the client's file system.** A tool that writes to disk anyway is caught by the file watcher and shown as the same diff against the editor's text. Which tools do which has to be checked.
- **Permission requests** (`session/request_permission`) become a card in the chat: allow once, always, or refuse.
- **Presets:** the two readability fixes become one-click prompts in the chat, with the content health numbers attached. Add "shorten", "fix grammar", "write the introduction".
- **Later:** an agent mode that may read other pages and run the site's scripts, with each action approved.

## Built so far

`npm run dev` opens the app; `npm run local -- <folder>` runs its server for a browser; `npm run test:e2e` runs the browser tests below against throwaway copies of the sample site.

| Phase | Done and tested | Not done yet |
|---|---|---|
| 1. Local app | First screen: start a new site (an Astro blog, or only pages), open a folder, get a site from an address. Four-step setup for a folder without settings, and a “Getting started” list. Read, edit, save with Cmd/Ctrl+S, conflict check against the file on disk, new page, delete, images, settings, scripts and the site preview running in the folder itself, works without Git. Electron window on the loopback server. | Git shipped in the app (the first time, it checks for Git, a name, a sign-in at GitHub and Node, and helps to get them; signing in goes through GitHub's own `gh`), a file watcher (the folder is read again when the window gets focus or a page is opened), small versions of images for lists, toasts. |
| 2. Publish | Publish screen: what changed, in words and as lines of the file, one page or several, what others published, commit message rules (`git.commitMessage`, `requiresCommitMessage`, `disableOnBranches`), commit, pull with rebase, push; the content submodule first, then the site (`git.submodule.*`, or the branch in `.gitmodules`); a clash is undone and explained; without a remote a version is kept locally. The app looks for changes from others at the start and every 15 minutes, which can be turned off. “Get latest” brings in what others published without committing or sending anything; when the same file changed here, nothing is touched and it says which. The dialog shows what changed in each file, word by word; a file can be left out or put back as it was. Each page has a history: what changed in every version, compared with now, and going back to one. A clash is combined in the app. Branches: make one, work on it and go back. | |
| 3. Settings | Reads `extends` (files and addresses), `.frontmatter/config`, and `frontmatter.config.js` once the folder is trusted. Settings screen works over every file the settings are in, and writes a change to the file it came from. “All settings”: the 98 settings of extension 10.14.0 from its own schema (`scripts/settings-schema.mjs`), unknown ones kept and shown. Scripts: add, change, remove, and edit the code of the script itself. | Hand-made editors only for content types, folders, snippets, scripts and general; the other structured settings (data files, taxonomy, modes, placeholders) are edited as JSON. Files under `.frontmatter/config` are read but not edited. |
| 4. AI over ACP | `src/local/ai`: driver for Copilot CLI, Gemini CLI, Antigravity, and Claude Code through its own command line (`claude.ts`). Tool choice under Site settings. Suggest on title, description, tags, categories, taxonomy. Change a line or selection in the text itself, with the differences marked, to keep or undo. Chat beside the page: reads the unsaved text, proposes changes as a diff to take or leave, asks before the tool runs something. Checked with a real one-word question through Copilot; everything else with a stand-in tool. | `promptCopilot` for scripts. Changes to other files than the open page are shown but not applied. Not tried with a real tool: a whole chat with file changes, Gemini (not signed in here), Antigravity, the Claude adapter. |
| 5. Extensibility and scripts | Trust step per folder. `extensibility.scripts` load in the window after trust (wider content policy only for that site): card image, title, description, tags, date, status, footer; panel view; custom fields. VS Code colour names are mapped. Script commands per operating system (`environments`). | `output`. Not yet looked at with the real blog trusted, only with a test script. |
| 6. Fields and panel | Editors for `block`, `json`, `file`, `dataFile`, `contentRelationship`, `customField`: no field type is read-only any more. Draft default respects `invert`. Check tab: required fields, SEO lengths, readability, keywords, broken links and images, and how a page looks in a search engine and when shared. A “/” menu and more formatting buttons. | Rich text, TOML and JSON front matter, placeholders beyond the existing ones. |
| 7. Dashboards | The site's own sort orders (`content.sorting`). Select several pages or images to run a script on them or delete them, or change the tags and status of several pages. Search in the text of pages. Media: alt text, caption and title, rename and move to another folder (pages follow), drop files from outside, crop, and where an image is used. Tags and categories: rename, merge, delete, add to the list. Calendar. Insights: posts per year and month, tags, categories, and the posts of a year. | Structure view, grouping. |

## Order of work

Sizes are relative: S, M, L. The test site is the check at the end of every phase.

| Phase | What | Size |
| --- | --- | --- |
| 1. Local app | Split GitHub calls from site assembly. Local backend: read, write, watch. Electron shell around a loopback server and a "trust this folder" step. Sign in, clone or open a folder, with Git shipped in the app. Runner in place. Prompt service, toasts, command registry. Open the test site, edit and save a page | L |
| 2. Publish | Save and publish, submodules first then the site, uncommitted changes and conflicts in plain words | M |
| 3. Settings in full | Extends, split files and `frontmatter.config.js` read as the extension does. Origin of every value. The settings panel for all settings | L |
| 4. AI | ACP connection from Seshboard, preferences, suggestions, `promptCopilot`, the chat with the client's file system | M |
| 5. Extensibility and scripts | `extensibility.scripts`, custom fields, panel view, card renderers. Field actions, placeholder scripts, the full script contract | M |
| 6. Fields and panel | `block`, `json`, `file`, `dataFile`, `contentRelationship`, rich text, TOML and JSON front matter, SEO, keywords, content health, validation, problems list | L |
| 7. Dashboards | Content list (structure, grouping, custom sort and filter, pins, per-page and multi-select actions), media metadata and file operations, snippet wrapper, data folders, taxonomy management, insights | L |
| 8. Shipping | Signing, notarisation, updates, Windows (the runner uses `sh -c` and Unix process groups) | M |
| 9. The rest | Modes, projects, templates, translations, raw-file mode, localisation | M |

Phases 3, 4 and 5 depend only on phase 1 and not on each other.

Seshboard's layout is a ready model for the app: a UI package, an engine in plain Node that runs in an Electron `utilityProcess` and owns processes and Git, and a protocol package between them.

## Still open

1. **Honour `.vscode/settings.json`?** The extension reads Front Matter settings from there and its panel writes four of them there. Reading it keeps existing projects working unchanged. Writing should go to `frontmatter.json` only.
2. **Copy quirks or fix them?** Where the extension's behaviour looks like a bug, fixing it means the two tools can differ on the same project.
3. **Claude Code:** settled: a driver of its own that starts the person's unmodified `claude`. Ask Anthropic before shipping this to others.
