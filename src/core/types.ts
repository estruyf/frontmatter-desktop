// The slice of the extension's settings the web editor understands. Names follow
// vscode-front-matter's `models/PanelSettings.ts` so the two stay easy to compare.

import type { TextRule } from './fieldRules';
import type { ImageRules, NamedSize } from './imageRules';

export type FieldType =
  | 'string' | 'number' | 'datetime' | 'boolean' | 'image' | 'choice' | 'tags' | 'categories'
  | 'draft' | 'taxonomy' | 'fields' | 'json' | 'block' | 'file' | 'dataFile' | 'list' | 'slug'
  | 'divider' | 'heading' | 'contentRelationship' | 'fieldCollection' | 'customField';

export interface Choice {
  id: string;
  title: string;
}

export interface WhenClause {
  fieldRef: string;
  operator: string;
  value: unknown;
  caseSensitive?: boolean;
}

export interface Field {
  title?: string;
  description?: string;
  name: string;
  type: FieldType;
  choices?: Array<string | Choice>;
  /** For `choice`: always with a box to search in. A long list has one anyway. */
  searchable?: boolean;
  /** For `choice`: something that is not in the list may be filled in too. Only this app reads it. */
  freeform?: boolean;
  single?: boolean;
  /** For a text: written with its formatting, and kept as Markdown or (also for `true`) as HTML. */
  wysiwyg?: boolean | string;
  /** For a text: what it is, when that needs more than a box to type in. Only this app reads it. */
  format?: 'url' | 'color';
  multiple?: boolean;
  hidden?: boolean;
  taxonomyId?: string;
  default?: unknown;
  /** For `fields`, and for a `block` that is a list of groups with fields of its own, without a
   *  `fieldGroup`. The extension shows such a list, but only this app can fill it in. */
  fields?: Field[];
  fieldGroup?: string | string[];
  taxonomyLimit?: number;
  singleValueAsString?: boolean;
  /** For `slug`: `false` when it only comes from the title. The extension ignores it elsewhere. */
  editable?: boolean;
  /** Emoji are written as `\u1F35E` in the file. Only for a field at the top of the page. */
  encodeEmoji?: boolean;
  required?: boolean;
  isPublishDate?: boolean;
  isModifiedDate?: boolean;
  isPreviewImage?: boolean;
  /** For `image`, in pixels: what an added image is cut and made smaller to. Only this app reads it. */
  imageSize?: { width?: number; height?: number };
  /** For a text: what it has to look like, and what to say when it doesn't. Only this app reads it. */
  validation?: TextRule;
  dateFormat?: string;
  numberOptions?: { isDecimal?: boolean; min?: number; max?: number; step?: number };
  when?: WhenClause;
  /** For `contentRelationship`: which pages, and what is kept of the one chosen. */
  contentTypeName?: string;
  contentTypeValue?: 'path' | 'slug';
  sameContentLocale?: boolean;
  /** Whether its words are translated for a page in another language. */
  translate?: boolean;
  /** For `dataFile`: the file, and the properties that are the value and the label. */
  dataFileId?: string;
  dataFileKey?: string;
  dataFileValue?: string;
  /** Other properties to keep: the page then gets a group with these and the key. */
  dataFileAdditionalFields?: string[];
  /** For `json`: the ids of the data types it has records of. */
  dataType?: string | string[];
  /** For `file`. */
  fileExtensions?: string[];
  /** For `customField`: the name the site's script registered the field under. */
  customType?: string;
  /** Scripts with a button at the field, as they are in the settings. Read them with `fieldActions`. */
  actions?: unknown;
}

export interface ContentType {
  name: string;
  fields: Field[];
  pageBundle?: boolean;
  fileType?: string;
  defaultFileName?: string;
  filePrefix?: string;
  slugTemplate?: string;
  previewPath?: string | null;
  trailingSlash?: boolean;
  clearEmpty?: boolean;
  /** Only for a page inside the folder of another one. */
  isSubContent?: boolean;
  /** Such a page can be there, but does not have to. */
  allowAsSubContent?: boolean;
  /** The id of a script that runs for each new page. */
  postScript?: string;
  /** Repo-relative path of a file whose text and fields a new page starts with. */
  template?: string;
}

export interface PageFolder {
  title: string;
  /** Repo-relative, no leading or trailing slash. May contain `*` wildcards. */
  path: string;
  excludeSubdir?: boolean;
  excludePaths?: string[];
  contentTypes?: string[];
  /** What its language is called, for a site with more than one. */
  locale?: string;
  /** The code of that language, such as `nl`. */
  language?: string;
  /** The folder in the settings that this one is a language of. */
  source?: string;
  /** Another language than the site's own: the same pages again. */
  translation?: boolean;
  disableCreation?: boolean;
  filePrefix?: string;
  previewPath?: string;
  trailingSlash?: boolean;
}

export interface Snippet {
  /** What the settings call it. */
  id?: string;
  title: string;
  description?: string;
  body: string;
  fields: Field[];
  openingTags?: string;
  closingTags?: string;
  isMediaSnippet?: boolean;
}

/** The part of JSON Schema data files use. */
export interface Schema {
  type?: string | string[];
  title?: string;
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
  default?: unknown;
  multiline?: boolean;
  format?: string;
}

/** A form that several data files, and fields, can have: `frontMatter.data.types`. */
export interface DataType {
  id: string;
  schema: Schema;
}

export interface DataFile {
  id: string;
  title: string;
  /** Repo-relative. */
  file: string;
  fileType: 'json' | 'yaml';
  labelField?: string;
  schema?: Schema;
  singleEntry?: boolean;
}

export interface DataFolder extends Omit<DataFile, 'file' | 'fileType'> {
  path: string;
}

export interface Script {
  id?: string;
  title: string;
  script: string;
  command?: string;
  type: 'content' | 'mediaFile' | 'mediaFolder';
  bulk?: boolean;
  contentTypes?: string[];
  /** Another script and command for one kind of computer. */
  environments?: Array<{ type: Platform; script: string; command: string }>;
}
export interface Placeholder {
  id: string;
  value: string;
  script?: Pick<Script, 'script' | 'command'>;
}
/** Something the app needs on this computer, and whether it is there. */
export interface Need {
  id: 'git' | 'name' | 'github' | 'node';
  /** `key`: no sign-in for https addresses, but there is an SSH key. */
  state: 'ok' | 'missing' | 'old' | 'key';
  version?: string;
  /** The version it should at least be. */
  wants?: string;
  /** The app can start getting it, or signing in, itself. */
  install?: boolean;
  /** For `name`: what Git has now. */
  name?: string;
  email?: string;
}
/** A program with a command line. */
export interface Terminal {
  id: string;
  name: string;
}
export type Platform = 'windows' | 'macos' | 'linux';

/** What the cards under Pages show. A field name, '' for the usual one, or null for nothing. */
export interface CardLook {
  title: string | null;
  description: string | null;
  date: boolean;
  state: boolean;
  tags: string | null;
  /** The scripts with a button on every card, by id or title. */
  scripts: string[];
}

export interface SiteConfig {
  /** Folder holding frontmatter.json, repo-relative; '' at the repo root. */
  root: string;
  folders: PageFolder[];
  contentTypes: ContentType[];
  fieldGroups: Array<{ id: string; title?: string; description?: string; fields: Field[] }>;
  /** Repo-relative folder that is served from the site root. */
  staticFolder: string;
  /** Asset paths are written relative to the content file (Astro `src/assets`). */
  staticRelative: boolean;
  fileTypes: string[];
  dateFormat?: string;
  timezone: string;
  draftField: { name: string; type: 'boolean' | 'choice'; choices?: string[]; invert?: boolean };
  tags: string[];
  categories: string[];
  customTaxonomy: Array<{ id: string; options: string[] }>;
  freeform: boolean;
  seo: { titleField: string; title: number; descriptionField: string; description: number };
  /** What the page check looks at: the extension's `frontMatter.contentHealth.*` settings. */
  health: { enabled: boolean; external: boolean; freshDays: number; minReadability: number };
  /** `frontMatter.validation.enabled`: false when nothing is said about values that don't fit. */
  validate?: boolean;
  commaSeparatedFields: string[];
  indentArrays: boolean;
  quoteStrings: boolean;
  frameworkId?: string;
  autoUpdateDate: boolean;
  /** How new files and slugs are named. */
  naming: { prefix: string; fileType: string; separator: string; preserveCasing: boolean; slugTemplate?: string; slugPrefix: string; slugSuffix: string };
  /** Where a page is on the site itself. */
  preview: { path?: string; trailingSlash?: boolean };
  websiteHost?: string;
  startCommand?: string;
  cards: CardLook;
  /** The site's own orders for the content list: `content.sorting`. */
  sorting: Array<{ id: string; title: string; name: string; order: 'asc' | 'desc'; type: 'string' | 'date' | 'number' }>;
  /** What the content list can be narrowed down by: `content.filters`. */
  filters: { folders: boolean; tags: boolean; categories: boolean; own: Array<{ title: string; name: string }> };
  /** The site's own `{{placeholders}}`: a fixed text, or what a script prints. */
  placeholders: Placeholder[];
  /** How changes go to the site's repository from a folder on this computer. */
  git: GitRules;
  snippets: Snippet[];
  /** Whether a snippet in a text gets the extension's comments around it. Undefined: when it needs them. */
  wrapSnippets?: boolean;
  dataFiles: DataFile[];
  dataTypes: DataType[];
  dataFolders: DataFolder[];
  scripts: Script[];
  /** The ones a page type can run for a new page, also those that are hidden. All have an id. */
  postScripts: Script[];
  /** Where the files are that a new page can start with. */
  templatesFolder: string;
  /** What the one is called that a new page starts with, unless a writer chooses another. */
  defaultTemplate?: string;
  /** Empty for a site where every file has the usual title, caption and description. */
  mediaTypes: MediaType[];
  /** What happens to an image that is added. Undefined: it stays as it is. */
  imageRules?: ImageRules;
  /** The sizes to choose from when resizing an image. Undefined: the usual ones. */
  imageSizes?: NamedSize[];
  /** Settings the site uses that only work in VS Code. Shown to the user. */
  notices: string[];
}

/** The extension's `frontMatter.git.*` settings. */
export interface GitRules {
  enabled: boolean;
  commitMessage: string;
  requiresCommitMessage: string[];
  disabledBranches: string[];
  submodule: { pull: boolean; push: boolean; branch?: string; folder?: string };
  /** Only this app reads it: changes go through a review on GitHub. Undefined: nobody said. */
  review?: boolean;
}

export interface GitChange {
  path: string;
  /** `folder`: a content folder (submodule) that moved to another version. */
  state: 'new' | 'changed' | 'deleted' | 'conflict' | 'folder';
}
/** One repository of a folder on this computer: the site, or a content folder inside it. */
export interface GitRepoState {
  /** '' for the site itself. */
  path: string;
  /** '' when it is on no branch. */
  branch: string;
  remote: boolean;
  upstream: boolean;
  /** The branch others get by default, usually the one the site is made from. Not always known. */
  base?: string;
  ahead: number;
  behind: number;
  busy: 'merge' | 'rebase' | null;
  changes: GitChange[];
}
export interface Branch {
  name: string;
  /** On this computer. */
  here: boolean;
  /** Where the site publishes to. */
  online: boolean;
  /** When its last version was made. */
  at: string;
}
/** The branches of the site (`path` is ''), or of a content folder in it. */
export interface BranchList {
  path: string;
  /** '' when it is on none. */
  current: string;
  base?: string;
  branches: Branch[];
}
/** One version of a file, as it was kept in Git. */
export interface FileVersion {
  commit: string;
  /** When, as an ISO date. */
  at: string;
  author: string;
  message: string;
  /** Where the file was then: it can have been renamed since. */
  path: string;
}
/** A file as it was last kept, and as it is now. Null: it was not there, or is gone. */
export interface FileComparison {
  state: GitChange['state'];
  before: string | null;
  after: string | null;
  /** Why there is no text to compare. */
  unreadable?: 'binary' | 'large';
}
/** A file that both sides changed. Null: that side does not have it. */
export interface CombineFile {
  path: string;
  before: string | null;
  mine: string | null;
  theirs: string | null;
  /** One of the two has to be chosen as a whole. */
  unreadable?: 'binary' | 'large';
  /** Who changed it elsewhere, and when. */
  by?: { name: string; at: string };
}
export interface CombineState {
  /** What was looked at, so that nothing is combined that is another version by then. */
  key: string;
  files: CombineFile[];
  /** Content folders that both moved to another version. Those need no answer. */
  folders: string[];
}
/** What becomes of a file: a text, or one of the two as it is, also when that is no file. */
export type Settled = { path: string } & ({ text: string } | { keep: 'mine' | 'theirs' });
export interface GitState {
  git: boolean;
  /** The content folders first: the order they are published in. */
  repos: GitRepoState[];
  /** Set when the place it publishes to could not be asked. */
  offline: boolean;
}

export type FrontMatterData = Record<string, unknown>;

/** What the content list needs. The full text is fetched when a file is opened. */
export interface PageFile {
  path: string;
  sha: string;
  /** Raw text up to and including the closing front matter delimiter. */
  head: string;
}

/** What the extension keeps about an image, in `.frontmatter/database/mediaDb.json`. */
export interface MediaMeta {
  title?: string;
  alt?: string;
  caption?: string;
  /** The site's own: `frontMatter.media.contentTypes`. */
  [own: string]: string | undefined;
}
/** Which details a kind of file has. */
export interface MediaType {
  name: string;
  /** Endings such as `png`. Null for every file without a type of its own. */
  fileTypes: string[] | null;
  fields: MediaField[];
}
export interface MediaField {
  name: string;
  title: string;
  /** One line. */
  single: boolean;
}

export interface MediaFile {
  path: string;
  sha: string;
  meta?: MediaMeta;
  /** When the file was changed last, in milliseconds. */
  modified?: number;
}

/** A Git submodule the site keeps content or settings in: a folder from another repository. */
export interface Mount {
  path: string;
  owner: string;
  repo: string;
  branch: string;
}

export interface Site {
  owner: string;
  repo: string;
  branch: string;
  mounts: Mount[];
  /** Data files that exist, by path. */
  data: MediaFile[];
  /** Whether this app can run the site: its preview and scripts. */
  runner: boolean;
  canPush: boolean;
  /** The folder on this computer. */
  local: { name: string; folder: string; trusted: boolean; /** There is a dialog to choose files with. */ canPick?: boolean; terminals?: Terminal[]; /** It opens when the app starts. */ first?: boolean; /** What the site's own code would do here, when it is not trusted yet. */ /** The kind of computer, for scripts that differ by it. */ platform: Platform; asksTrust: string[]; /** The site's own scripts for this app, once it is trusted. */ extensions: string[] };
  config: SiteConfig;
  pages: PageFile[];
  media: MediaFile[];
  /** Files that a new page can start with. */
  templates: string[];
  /** Pages that stay on top of the list. Only where they can be changed from here. */
  pins?: string[];
}

/** A file of the site, for the list of all of them. */
export interface SiteFile {
  path: string;
  size: number;
  mtime: number;
}
/** What is in a file, or why that can't be shown. */
export type FileContent = { kind: 'text'; text: string } | { kind: 'binary' | 'large' };

/** The site as the server sends it: without the text of pages the browser still has. */
export interface SiteAnswer extends Omit<Site, 'pages'> {
  pages: Array<Omit<PageFile, 'head'> & { head?: string }>;
}

export interface SiteAbout {
  address?: string;
  /** The languages it has, and its main one. */
  languages?: { codes: string[]; main?: string };
  /** Where Hugo's pages are, from the top of the repository. */
  content?: string;
  /** The address of the pages in a section, as Hugo writes it: `/blog/:slug/`. */
  permalinks?: Record<string, string>;
  /** What a new page in a section starts with. `default` is for all others. */
  archetypes: Array<{ name: string; head: string }>;
}

/** The settings file, and what is in the repository to fill it with. */
export interface SettingsInfo {
  branch: string;
  canPush: boolean;
  path: string;
  /** null when there is no settings file yet. */
  sha: string | null;
  text: string;
  /** The other files the settings are spread over: the ones the site extends, and the ones
   *  under `.frontmatter/config`. Only where they can be changed from here. */
  others?: Array<{ path: string; sha: string; text: string; kind: 'extends' | 'split' }>;
  /** Folders that look like content, with the front matter of some of their pages. */
  folders: Array<{ path: string; count: number; likely: boolean; heads: string[] }>;
  /** There is a dialog to choose files and folders of the site with. */
  canPick?: boolean;
  /** Files that can be a script of the site. */
  scripts: string[];
  /** Files that look like the site's data. */
  data: string[];
  /** Every folder in the repository. */
  directories: string[];
  framework: { id: string; folder: string } | null;
  /** What the settings of that framework tell. */
  about?: SiteAbout;
  /** Astro's collections file, and the local files it imports. */
  astro: { path: string; files: Record<string, string> } | null;
}

/** One file in a save. `baseSha` is the version the edit started from; null = new file. */
export interface FileChange {
  path: string;
  baseSha: string | null;
  content?: string;
  base64?: string;
  remove?: boolean;
}
