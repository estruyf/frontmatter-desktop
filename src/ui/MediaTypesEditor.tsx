// What can be filled in for an image or another media file: `frontMatter.media.contentTypes`.

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { camel } from '../core/dataForm';
import { addTo, setAt, swapWithNext } from '../core/jsonc';
import { MEDIA_TYPES, type Raw } from '../core/settings';
import { Extras, ItemButtons, Select, Text } from './Form';
import type { PanelProps } from './TypesEditor';

const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg'];
const VIDEOS = ['mp4', 'webm', 'mov', 'm4v'];
const AUDIO = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac'];
const PDFS = ['pdf'];
const KINDS: Record<string, string[]> = { images: IMAGES, videos: VIDEOS, both: [...IMAGES, ...VIDEOS], audio: AUDIO, pdfs: PDFS };
/** As the extension has them for a file without details of its own. */
const START = [{ title: 'Alt text', name: 'alt', type: 'string', single: true }, { title: 'Caption', name: 'caption', type: 'string', single: true }, { title: 'Title', name: 'title', type: 'string', single: true }];

const listOf = (v: unknown) => (Array.isArray(v) ? v : []);
const endings = (t: Raw): string[] => listOf(t.fileTypes).map((e) => String(e).replace(/^\./, '').toLowerCase());
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const kindOf = (t: Raw) => (endings(t).length === 0 ? 'all' : Object.keys(KINDS).find((k) => same(endings(t), KINDS[k])) ?? 'own');

export function MediaTypesEditor({ raw, disabled, onEdit }: PanelProps) {
  const types = listOf(raw[MEDIA_TYPES]).filter((t) => t && typeof t === 'object') as Raw[];
  const covered = types.flatMap((t) => (endings(t).length > 0 ? endings(t) : Object.values(KINDS).flat()));
  const add = (name: string, fileTypes: string[]) => onEdit((t) => addTo(t, [MEDIA_TYPES], { name, fileTypes, fields: [...(name === 'Images' ? START : START.slice(1)), { title: '', name: '', type: 'string', single: true }] }));
  const offers = ([['Images', IMAGES], ['Videos', VIDEOS], ['Audio', AUDIO], ['PDFs', PDFS]] as const).filter(([, list]) => !list.some((e) => covered.includes(e)));
  return (
    <div className="stack wide">
      {types.length === 0 && <p>Every image has a description, a caption and a title. Add your own details to that, such as a photographer or a licence. A snippet for images can use them too.</p>}
      {types.map((t, i) => <TypeForm key={i} type={t} index={i} count={types.length} disabled={disabled} onEdit={onEdit} />)}
      {offers.length > 0 && <div className="row wrap">{offers.map(([name, list]) => <button key={name} type="button" className="button" disabled={disabled} onClick={() => add(name, [...list])}><Plus size={14} /> Own details for {name === 'PDFs' ? name : name.toLowerCase()}</button>)}</div>}
    </div>
  );
}

function TypeForm({ type: t, index, count, disabled, onEdit }: { type: Raw; index: number; count: number; disabled: boolean; onEdit: PanelProps['onEdit'] }) {
  const path = [MEDIA_TYPES, index];
  const fields = listOf(t.fields) as Raw[];
  const [own, setOwn] = useState(false);
  const kind = own ? 'own' : kindOf(t);
  const set = (key: string, value: unknown) => onEdit((x) => setAt(x, [...path, key], value));
  const name = String(t.name || 'Media');
  return (
    <section className="sheet entry stack" aria-label={name}>
      <div className="row"><h2 className="grow">{name}</h2><ItemButtons name={name} index={index} count={count} disabled={disabled} onDelete={() => onEdit((x) => setAt(x, path, undefined))} /></div>
      <div className="pair">
        <Text label="Name" value={t.name} disabled={disabled} onChange={(v) => set('name', v)} />
        <Select
          label="For which files" value={kind} disabled={disabled}
          options={[['images', 'Images'], ['videos', 'Videos'], ['both', 'Images and videos'], ['audio', 'Audio'], ['pdfs', 'PDFs'], ['own', 'Some kinds of files'], ...(kindOf(t) === 'all' ? [['all', 'Everything else'] as [string, string]] : [])]}
          onChange={(v) => {
            setOwn(v === 'own');
            if (v !== 'own' && v !== 'all') {
              set('fileTypes', KINDS[v]);
            }
          }}
        />
      </div>
      {kind === 'own' && <Endings value={endings(t)} disabled={disabled} onChange={(v) => set('fileTypes', v)} />}
      <h3>Details to fill in</h3>
      <ul className="field-list">
        {fields.map((f, i) => (
          <Detail
            key={`${fields.length} ${i}`} field={f} index={i} count={fields.length} disabled={disabled} path={[...path, 'fields', i]} onEdit={onEdit}
            onMove={(by) => onEdit((x) => swapWithNext(x, [...path, 'fields'], by === 1 ? i : i - 1))}
          />
        ))}
      </ul>
      <div><button type="button" className="button" disabled={disabled} onClick={() => onEdit((x) => addTo(x, [...path, 'fields'], { title: '', name: '', type: 'string', single: true }))}><Plus size={14} /> Add a detail</button></div>
      <p className="hint">The names <code>alt</code>, <code>caption</code> and <code>title</code> are the ones Front Matter puts in a page by itself.</p>
      <Extras value={t} known={['name', 'fileTypes', 'fields']} />
    </section>
  );
}

/** Typed with commas, and only kept once it is a list: a comma at the end is on its way to one. */
function Endings({ value, disabled, onChange }: { value: string[]; disabled: boolean; onChange: (list: string[]) => void }) {
  const [typed, setTyped] = useState(value.join(', '));
  return <Text label="Endings of their names" code value={typed} placeholder="png, jpg" disabled={disabled} hint="With commas between them." onChange={(v) => (setTyped(v), onChange([...new Set(v.split(/[\s,]+/).map((e) => e.replace(/^\./, '').toLowerCase()).filter(Boolean))]))} />;
}

function Detail({ field: f, index, count, disabled, path, onEdit, onMove }: { field: Raw; index: number; count: number; disabled: boolean; path: Array<string | number>; onEdit: PanelProps['onEdit']; onMove: (by: -1 | 1) => void }) {
  // The name follows the title until someone chooses it, and never for one that images have.
  const [fresh, setFollow] = useState(!f.name && !f.title);
  const follow = fresh && String(f.name ?? '') === camel(String(f.title ?? ''));
  return (
    <li className="media-detail">
      <Text label="Title" value={f.title} disabled={disabled} placeholder="Such as Photographer" onChange={(v) => onEdit((t) => (follow ? setAt(setAt(t, [...path, 'title'], v), [...path, 'name'], camel(v)) : setAt(t, [...path, 'title'], v)))} />
      <Text label="Name" code value={f.name} disabled={disabled} onChange={(v) => (setFollow(false), onEdit((t) => setAt(t, [...path, 'name'], v.trim())))} />
      <Select label="Size" value={f.single ? 'one' : 'more'} disabled={disabled} options={[['one', 'One line'], ['more', 'More lines']]} onChange={(v) => onEdit((t) => setAt(t, [...path, 'single'], v === 'one' || undefined))} />
      <ItemButtons name={String(f.title || f.name || 'detail')} index={index} count={count} disabled={disabled} onMove={onMove} onDelete={() => onEdit((t) => setAt(t, path, undefined))} />
    </li>
  );
}
