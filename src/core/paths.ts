// Repo-relative path helpers. Always `/`, never a leading slash.

export const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const extname = (p: string) => {
  const name = basename(p);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** Join and normalise. Returns null when the result would climb out of the repo. */
export function join(...parts: string[]): string | null {
  const out: string[] = [];
  for (const segment of parts.join('/').split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (out.length === 0) {
        return null;
      }
      out.pop();
    } else {
      out.push(segment);
    }
  }
  return out.join('/');
}

export function relative(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) {
    i++;
  }
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

export const isInside = (folder: string, path: string) => folder === '' || path.startsWith(`${folder}/`);

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
export const isImage = (p: string) => IMAGE.test(p);
export const isVideo = (p: string) => /\.(mp4|webm|mov|m4v)$/i.test(p);
export const isAudio = (p: string) => /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i.test(p);
export const isPdf = (p: string) => /\.pdf$/i.test(p);
export const isMedia = (p: string) => isImage(p) || isVideo(p) || isAudio(p) || isPdf(p);

const MIME: Record<string, string> = {
  svg: 'image/svg+xml', jpg: 'image/jpeg', mov: 'video/quicktime', m4v: 'video/mp4', pdf: 'application/pdf',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', oga: 'audio/ogg', opus: 'audio/ogg',
};
/** What a browser has to be told about a media file. */
export const mediaMime = (p: string) => MIME[extname(p)] ?? `${isVideo(p) ? 'video' : isAudio(p) ? 'audio' : 'image'}/${extname(p)}`;
/** What to call it. */
export const mediaNoun = (p: string) => (isVideo(p) ? 'video' : isAudio(p) ? 'audio file' : isPdf(p) ? 'PDF' : 'image');

/** What an upload may be. No SVG: it can carry script, and it would be served from the
 *  customer's own site. Existing SVGs can still be picked. */
const UPLOAD = /\.(png|jpe?g|gif|webp|avif|mp4|webm|mp3|m4a|aac|ogg|oga|opus|wav|flac|pdf)$/i;
const CONTENT = /\.(md|mdx|markdown)$/i;

/** The only paths a save may touch, checked on the server.
 *
 *  A stolen session or a bug in the editor must not be able to reach a workflow file, a
 *  build script or a package manifest: writing one of those is code execution in the
 *  customer's CI. */
export const isWritablePath = (path: string): boolean => isSafePath(path) && (CONTENT.test(path) || UPLOAD.test(path));

/** Any file but the ones that steer Git, GitHub or a build. */
export function isSafePath(path: string): boolean {
  if (typeof path !== 'string' || path.length > 1000 || join(path) !== path) {
    return false;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\\\x00-\x1f\x7f]/.test(path)) {
    return false;
  }
  if (path.split('/').some((s) => /^\.git/i.test(s) || s === 'node_modules')) {
    return false;
  }
  return true;
}
/** Any file that may be looked at. Also the ones that steer Git or GitHub, which can not be
 *  written from here; not what Git keeps for itself, or packages. */
export const isReadablePath = (path: string): boolean =>
  // eslint-disable-next-line no-control-regex
  typeof path === 'string' && !!path && path.length <= 1000 && join(path) === path && !/[\\\x00-\x1f\x7f]/.test(path) && !path.split('/').some((s) => /^(\.git|node_modules)$/i.test(s));
export const isUploadable = (name: string) => UPLOAD.test(name);

/** `*` matches within a segment, `**` across segments. */
export function globToRegExp(glob: string): RegExp {
  const source = glob
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) => {
      if (part === '**/') {
        return '(?:.*/)?';
      }
      if (part === '**') {
        return '.*';
      }
      return part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}$`, 'i');
}

export const SCRIPT_TYPES = ['mjs', 'js', 'cjs', 'ts', 'mts', 'py', 'sh', 'ps1', 'rb'];
/** A script the settings can name. Never one that Git, or an install, runs by itself. */
export const isScriptPath = (path: string) =>
  isSafePath(path) && SCRIPT_TYPES.includes(extname(path)) && !path.split('/').some((s) => s === 'node_modules' || s.startsWith('.git') || s === '.husky' || s === '.vscode');
