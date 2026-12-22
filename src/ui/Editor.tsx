import { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ExternalLink, MonitorPlay, Play, Trash2 } from 'lucide-react';
import { folderFor } from '../core/config';
import { previewPath } from '../core/create';
import { formatDate } from '../core/dates';
import { contentTypeFor, missingRequired } from '../core/fields';
import { parseFile, sameValue, updateFile } from '../core/frontmatter';
import { imageValue, mediaFolders, resolveImage, uploadPath } from '../core/media';
import { basename, isUploadable } from '../core/paths';
import { rebase } from '../core/rebase';
import { scriptsFor } from '../core/scripts';
import type { FileChange, FrontMatterData, PageFile, Site } from '../core/types';
import { type ApiError, assetUrl, getPage, saveFiles } from './api';
import type { PendingRun } from './App';
import { Confirm } from './Confirm';
import { Fields } from './Fields';
import { type Images, ImagesContext, MAX_IMAGE, toBase64 } from './images';
import { MarkdownEditor } from './MarkdownEditor';
import { MediaDialog } from './MediaDialog';
import { type Draft, freshDraft as fresh, isDirty, type SetDraft, type Saved } from './site';
import { SiteFrame } from './SiteFrame';
import { SnippetDialog } from './SnippetsView';
import type { Workspace } from './workspace';

interface Clash {
  theirs: { sha: string; text: string };
  fields: Array<string | null>;
}

interface Props {
  site: Site;
  page: PageFile;
  draft: Draft | undefined;
  setDraft: SetDraft;
  onSaved: Saved;
  nonce: string;
  workspace: Workspace;
  onRun: (run: PendingRun) => void;
  /** The page was deleted or a new one thrown away. */
  onGone: () => void;
}

export function Editor({ site, page, draft, setDraft, onSaved, nonce, workspace, onRun, onGone }: Props) {
  const { config } = site;
  const { path } = page;
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const [clash, setClash] = useState<Clash | null>(null);
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<{ done: (value: string) => void } | null>(null);
  const [snippet, setSnippet] = useState<{ selection: string; insert: (text: string) => void } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [side, setSide] = useState<'fields' | 'site'>('fields');
  const sidePanel = useRef<HTMLElement>(null);
  const messageDialog = useRef<HTMLDialogElement>(null);
  const reserved = useRef(new Set<string>());

  const loaded = !!draft;
  useEffect(() => {
    if (loaded) {
      return;
    }
    let current = true;
    getPage(site, path).then(
      (p) => current && setDraft(path, (d) => d ?? fresh(p.sha, p.text)),
      (e) => current && setError(e as ApiError),
    );
    return () => {
      current = false;
    };
  }, [loaded, site, path, setDraft]);

  const parsed = useMemo(() => (draft ? parseFile(draft.original) : null), [draft?.original]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useMemo(() => {
    const next: FrontMatterData = { ...parsed?.data, ...draft?.changes };
    Object.keys(next).forEach((k) => next[k] === undefined && delete next[k]);
    return next;
  }, [parsed, draft?.changes]);

  if (!draft || !parsed) {
    return (
      <div className="empty" role={error ? 'alert' : 'status'}>
        <p>{error ? error.message : 'Opening…'}</p>
        {error?.status === 401 && <a className="button primary" href="/api/auth/login">Sign in again</a>}
      </div>
    );
  }

  const type = contentTypeFor(data, path, config);
  const dirty = isDirty(draft);
  const locked = !site.canPush || saving;
  const title = String(data[config.seo.titleField] || data.title || basename(path));
  const update = (change: (d: Draft) => Draft) => {
    setSaved('');
    setDraft(path, (d) => d && change(d));
  };
  const setField = (name: string, value: unknown) =>
    update((d) => {
      const { [name]: _, ...changes } = d.changes;
      const before = parsed.data[name];
      // Emptying something that was never filled in is not a change.
      const same = sameValue(value, before) || ((value === undefined || value === '') && (before === undefined || before === null));
      return { ...d, changes: same ? changes : { ...changes, [name]: value } };
    });

  const shas = new Map(site.media.map((m) => [m.path, m.sha]));
  const pending = new Map(draft.uploads.map((u) => [u.path, u.url]));
  const exists = (p: string) => shas.has(p) || pending.has(p);
  const urlOf = (p: string) => pending.get(p) ?? assetUrl(site, p, shas.get(p)!);
  const folders = mediaFolders([...shas.keys()], path, type, config);

  const addUpload = async (file: File, folder = folders.preferred): Promise<string> => {
    const name = file.name && isUploadable(file.name) ? file.name : `image.${file.type.split('/')[1]?.replace('jpeg', 'jpg')}`;
    if (!isUploadable(name)) {
      throw new Error('Use a PNG, JPEG, GIF, WebP or AVIF image.');
    }
    if (file.size > MAX_IMAGE) {
      throw new Error(`This image is ${(file.size / 1e6).toFixed(1)} MB. The limit is ${MAX_IMAGE / 1e6} MB.`);
    }
    const base64 = await toBase64(file);
    // Two images dropped together are both still unknown to the site, hence `reserved`.
    const target = uploadPath(folder, name, (p) => exists(p) || reserved.current.has(p));
    reserved.current.add(target);
    const upload = { path: target, base64, url: URL.createObjectURL(file) };
    update((d) => ({ ...d, uploads: [...d.uploads, upload] }));
    return imageValue(target, path, type, config);
  };

  const images: Images = {
    site,
    urlFor: (value) => {
      if (/^(https:)?\/\//i.test(value)) {
        return value;
      }
      const found = resolveImage(value, path, config, exists);
      return found && urlOf(found);
    },
    choose: (done) => setChoosing({ done }),
    add: addUpload,
  };

  const scripts = scriptsFor(config.scripts, type);
  const livePath = previewPath(path, data, type, folderFor(path, config), config);
  const missing = missingRequired(type.fields, data);
  const extra = Object.keys(data).filter((k) => !type.fields.some((f) => f.name === k));

  const save = async (note: string) => {
    messageDialog.current?.close();
    setSaving(true);
    setError(null);
    setSaved('');
    let { sha, original, body } = draft;
    const changes = { ...draft.changes };
    if (config.autoUpdateDate) {
      const modified = type.fields.find((f) => f.type === 'datetime' && f.isModifiedDate);
      if (modified && parsed.editable) {
        changes[modified.name] = formatDate(new Date(), parsed.data[modified.name], { format: modified.dateFormat || config.dateFormat, timezone: config.timezone });
      }
    }
    let merged = false;
    try {
      for (;;) {
        const text = updateFile(original, changes, body, config);
        // An image that was added and then removed from the text again isn't committed.
        const used = draft.uploads.filter((u) => text.includes(basename(u.path)));
        try {
          const files: FileChange[] = [{ path, baseSha: sha, content: text }, ...used.map((u) => ({ path: u.path, baseSha: null, base64: u.base64 }))];
          const result = await saveFiles(site, files, note);
          onSaved(files, result.shas);
          setDraft(path, (d) => fresh(result.shas[path], text, (d?.revision ?? 0) + (merged ? 1 : 0)));
          setSaved(result.warning ? result.warning : merged ? 'Saved, together with changes someone else made in the meantime.' : `Saved to ${site.branch}.`);
          return;
        } catch (e) {
          const api = e as ApiError;
          if (api.status === 409 && sha === null) {
            throw new Error('A file with this name was added on GitHub in the meantime. Make a new page with another title, and copy your text over.');
          }
          if (api.status !== 409 || !api.conflicts.includes(path) || merged) {
            throw e;
          }
          // Someone else saved this file. Edits to different things can simply be combined.
          const theirs = await getPage(site, path);
          const next = rebase(original, theirs.text, changes, body);
          const fields = next.clashes.filter((f) => f === null || f in draft.changes);
          if (fields.length > 0) {
            setClash({ theirs, fields });
            return;
          }
          ({ sha, text: original } = theirs);
          body = next.body;
          merged = true;
        }
      }
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setSaving(false);
    }
  };

  const settle = (mine: boolean) => {
    if (!clash) {
      return;
    }
    const { theirs } = clash;
    update((d) =>
      mine
        ? { ...d, sha: theirs.sha, original: theirs.text, body: rebase(d.original, theirs.text, d.changes, d.body).body, revision: d.revision + 1 }
        : fresh(theirs.sha, theirs.text, d.revision + 1),
    );
    setClash(null);
  };

  const startSite = () => {
    setSide('site');
    void workspace.open();
    // On a small screen the site is below the text.
    if (matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => sidePanel.current?.scrollIntoView());
    }
  };

  const what = [...Object.keys(draft.changes).map((k) => type.fields.find((f) => f.name === k)?.title || k), ...(draft.body !== parsed.body ? ['text'] : [])];
  return (
    <ImagesContext value={images}>
      <div className="editor">
        <div className="editor-head">
          <div className="grow">
            <h1>{title}</h1>
            <p className="page-path">{path}</p>
          </div>
          <span role="status" className={saved ? 'saved' : 'muted'}>{saving ? 'Saving…' : saved || (dirty ? 'Unsaved changes' : '')}</span>
          {dirty && !saving && <button className="button" onClick={() => {
            if (!confirm(draft.sha === null ? 'Throw away this new page?' : 'Discard your changes to this file?')) {
              return;
            }
            if (draft.sha === null) {
              onGone();
              setDraft(path, () => undefined);
            } else {
              setDraft(path, (d) => d && fresh(d.sha, d.original, d.revision + 1));
            }
          }}>Discard</button>}
          {workspace.available && side === 'fields' && (workspace.state === 'off' || workspace.state === 'failed') && (
            <button className="button" title="Run your site and show this page next to the text" onClick={startSite}><MonitorPlay size={15} /> Start site</button>
          )}
          {scripts.length > 0 && workspace.available && (
            <details className="menu" onClick={(e) => (e.target as HTMLElement).closest('button') && (e.currentTarget.open = false)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && (e.currentTarget.open = false)}>
              <summary className="button"><Play size={15} /> Scripts</summary>
              <div>{scripts.map((s) => <button key={s.title} disabled={locked} onClick={() => onRun({ script: s, targets: [{ path, data }] })}>{s.title}</button>)}</div>
            </details>
          )}
          {draft.sha !== null && site.canPush && <button className="button" aria-label="Delete page" title="Delete page" disabled={saving} onClick={() => setDeleting(true)}><Trash2 size={16} /></button>}
          <button
            className="button primary"
            disabled={!dirty || locked || !!clash}
            onClick={() => {
              setMessage(`${draft.sha === null ? 'Add' : 'Update'} “${title}”`);
              messageDialog.current?.showModal();
            }}
          >
            Save…
          </button>
        </div>

        {!site.canPush && <p className="notice">You can read this repository but not change it.</p>}
        {error && (
          <div className="notice bad" role="alert">
            {error.message}
            {error.status === 401 && <> <a href="/api/auth/login" target="_blank" rel="noreferrer">Sign in again in a new tab</a>, then save. Your changes stay here.</>}
          </div>
        )}
        {clash && (
          <div className="notice bad" role="alert">
            <p><strong>Someone else also changed {clash.fields.map((f) => (f === null ? 'the text' : `“${type.fields.find((x) => x.name === f)?.title || f}”`)).join(' and ')}.</strong> Which version do you want to keep?</p>
            <div className="row">
              <button className="button" onClick={() => settle(true)}>Keep mine</button>
              <button className="button" onClick={() => settle(false)}>Use theirs and drop my changes</button>
            </div>
          </div>
        )}

        {/* Typing while a save runs would be lost when the saved version comes back. */}
        <div className={side === 'site' ? 'panes split' : 'panes'} inert={saving}>
          <section className="sheet" aria-label="Text">
            <div className="tabs" role="group" aria-label="View">
              <button aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button>
              <button aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
            </div>
            <div hidden={preview}>
              <MarkdownEditor key={draft.revision} value={draft.body} readOnly={!site.canPush} nonce={nonce} onChange={(body) => update((d) => ({ ...d, body }))} onSnippet={config.snippets.length > 0 ? (selection, insert) => setSnippet({ selection, insert }) : undefined} onError={(m) => setError({ message: m, status: 0 } as ApiError)} />
            </div>
            {preview && (
              <article className="preview">
                <Markdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    img: ({ src, alt }) => <img src={images.urlFor(String(src ?? '')) ?? undefined} alt={alt} />,
                    a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
                  }}
                >
                  {draft.body}
                </Markdown>
                {/\.mdx$/i.test(path) && <p className="hint">Components in this file only show on the site itself.</p>}
              </article>
            )}
          </section>

          <aside ref={sidePanel} className="fields" aria-label={side === 'site' ? 'Site' : 'Fields'}>
            {workspace.available && (
              <div className="tabs" role="group" aria-label="Side">
                <button aria-pressed={side === 'fields'} onClick={() => setSide('fields')}>Fields</button>
                <button aria-pressed={side === 'site'} onClick={() => setSide('site')}>Site</button>
              </div>
            )}
            {side === 'site' ? <SiteFrame workspace={workspace} path={livePath} /> : <>
            {parsed.problem && <p className="notice">{parsed.problem}</p>}
            {(parsed.editable || Object.keys(parsed.data).length > 0) && (
              <Fields key={draft.revision} fields={type.fields} data={data} config={config} disabled={locked || !parsed.editable} onChange={setField} />
            )}
            {extra.length > 0 && <p className="hint">Also in this file, and left as is: {extra.join(', ')}.</p>}
            {config.websiteHost && draft.sha !== null && <p className="hint"><a href={config.websiteHost.replace(/\/$/, '') + livePath} target="_blank" rel="noreferrer">Open the published page <ExternalLink size={13} /></a></p>}
            </>}
          </aside>
        </div>

        <dialog ref={messageDialog} className="save" aria-label="Save changes">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save(message ?? '');
            }}
          >
            <h2>Save to {site.branch}</h2>
            <p>{draft.sha === null ? 'This adds a new page.' : `Changed: ${what.join(', ')}.`} If your site deploys from this branch, this publishes it.</p>
            {missing.length > 0 && <p className="notice">Still empty, but required: {missing.join(', ')}.</p>}
            <label className="field">Describe the change<input value={message ?? ''} onChange={(e) => setMessage(e.target.value)} /></label>
            <div className="row end">
              <button type="button" className="button" onClick={() => messageDialog.current?.close()}>Cancel</button>
              <button className="button primary">Commit to {site.branch}</button>
            </div>
          </form>
        </dialog>

        {snippet && (
          <SnippetDialog snippets={config.snippets} config={config} selection={snippet.selection} action="Insert" onUse={snippet.insert} onClose={() => setSnippet(null)} />
        )}
        {deleting && (
          <Confirm
            title={`Delete “${title}”?`}
            action={`Delete from ${site.branch}`}
            onClose={() => setDeleting(false)}
            onConfirm={async () => {
              const files: FileChange[] = [{ path, baseSha: draft.sha, remove: true }];
              await saveFiles(site, files, `Delete “${title}”`);
              onGone();
              onSaved(files);
              setDraft(path, () => undefined);
            }}
          >
            <p>This removes <code>{path}</code>. If your site deploys from this branch, the page goes offline. The file stays in the history of the repository.</p>
          </Confirm>
        )}
        {choosing && (
          <MediaDialog
            images={[...pending.keys(), ...shas.keys()].map((p) => ({ path: p, url: urlOf(p) }))}
            folders={folders.folders}
            preferred={folders.preferred}
            onClose={() => setChoosing(null)}
            onPick={(p) => {
              choosing.done(imageValue(p, path, type, config));
              setChoosing(null);
            }}
            onUpload={async (file, folder) => {
              choosing.done(await addUpload(file, folder));
              setChoosing(null);
            }}
          />
        )}
      </div>
    </ImagesContext>
  );
}
