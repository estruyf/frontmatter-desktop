// The slice of the extension's settings the web editor understands. Names follow
// vscode-front-matter's `models/PanelSettings.ts` so the two stay easy to compare.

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
  single?: boolean;
  wysiwyg?: boolean | string;
  multiple?: boolean;
  hidden?: boolean;
  taxonomyId?: string;
  default?: unknown;
  fields?: Field[];
  fieldGroup?: string | string[];
  taxonomyLimit?: number;
  singleValueAsString?: boolean;
  editable?: boolean;
  required?: boolean;
  isPublishDate?: boolean;
  isModifiedDate?: boolean;
  isPreviewImage?: boolean;
  dateFormat?: string;
  numberOptions?: { isDecimal?: boolean; min?: number; max?: number; step?: number };
  when?: WhenClause;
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
  isSubContent?: boolean;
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
  locale?: string;
  disableCreation?: boolean;
  filePrefix?: string;
  previewPath?: string;
  trailingSlash?: boolean;
}

export interface Snippet {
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
  title: string;
  script: string;
  command?: string;
  type: 'content' | 'mediaFile' | 'mediaFolder';
  bulk?: boolean;
  contentTypes?: string[];
}

export interface SiteConfig {
  /** Folder holding frontmatter.json, repo-relative; '' at the repo root. */
  root: string;
  folders: PageFolder[];
  contentTypes: ContentType[];
  fieldGroups: Array<{ id: string; fields: Field[] }>;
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
  snippets: Snippet[];
  dataFiles: DataFile[];
  dataFolders: DataFolder[];
  scripts: Script[];
  /** Settings the site uses that only work in VS Code. Shown to the user. */
  notices: string[];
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
}

export interface MediaFile {
  path: string;
  sha: string;
  meta?: MediaMeta;
}

/** A Git submodule the site keeps content or settings in: a folder from another repository. */
export interface Mount {
  path: string;
  owner: string;
  repo: string;
  branch: string;
}

/** A page with a version that is saved but not published. */
export interface DraftFile {
  path: string;
  commit: string;
  head: string;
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
  private: boolean;
  config: SiteConfig;
  pages: PageFile[];
  media: MediaFile[];
  drafts: DraftFile[];
}

/** The site as the server sends it: without the text of pages the browser still has. */
export interface SiteAnswer extends Omit<Site, 'pages'> {
  pages: Array<Omit<PageFile, 'head'> & { head?: string }>;
}

/** The settings file, and what is in the repository to fill it with. */
export interface SettingsInfo {
  branch: string;
  canPush: boolean;
  path: string;
  /** null when there is no settings file yet. */
  sha: string | null;
  text: string;
  /** Folders that look like content, with the front matter of some of their pages. */
  folders: Array<{ path: string; count: number; likely: boolean; heads: string[] }>;
  /** Every folder in the repository. */
  directories: string[];
  framework: { id: string; folder: string } | null;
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
