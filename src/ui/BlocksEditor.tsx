import { Lock, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { camel } from '../core/dataForm';
import { expandFields } from '../core/config';
import { addTo, setAt } from '../core/jsonc';
import { languagesOf } from '../core/languages';
import { FIELD_GROUPS, type FieldGroup, forgetGroup, ownGroups, usesOfGroup } from '../core/settings';
import { Confirm } from './Confirm';
import { FieldForm, FieldsEditor } from './FieldsEditor';
import { Extras, Text } from './Form';
import { FormPreview, type PanelProps } from './TypesEditor';

const KNOWN = ['id', 'title', 'description', 'fields'];

/** Groups of fields that can be used more than once: as blocks in a page, or in a page type. */
export function BlocksEditor(props: PanelProps) {
  const { site, raw, sources, disabled, onEdit } = props;
  const groups = ownGroups(raw);
  const [selected, setSelected] = useState(0);
  const here = new Set(sources.flatMap((s) => ownGroups(s.raw).map((g) => g.id)));
  // One that was renamed or deleted here is still in what is saved, so only split files count.
  const others = site.config.fieldGroups.filter((g) => !here.has(g.id) && (props.info.others ?? []).some((o) => o.kind === 'split' && o.text.includes(`"${g.id}"`)));
  const group = groups[selected];
  return (
    <div className="data">
      <div>
        <ul className="entries" aria-label="Blocks">
          {groups.map((g, i) => <li key={i}><button aria-pressed={i === selected} onClick={() => setSelected(i)}>{g.title || g.id || 'New block'}</button></li>)}
        </ul>
        <button className="button" disabled={disabled} onClick={() => (onEdit((t) => addTo(t, [FIELD_GROUPS], { id: '', title: '', fields: [] })), setSelected(groups.length))}><Plus size={14} /> Add</button>
        {others.length > 0 && (
          <div className="elsewhere">
            <p className="hint"><Lock size={12} /> In other settings files:</p>
            <ul className="hint">{others.map((g) => <li key={g.id}>{g.title || g.id}</li>)}</ul>
          </div>
        )}
      </div>
      {group ? <BlockForm key={selected} {...props} group={group} index={selected} onGone={() => setSelected(Math.max(0, selected - 1))} /> : (
        <section className="sheet entry stack" aria-label="No blocks yet">
          <h2>No blocks yet</h2>
          <p>A block is a small form of its own, such as a quote, a step of a recipe or a question with its answer. Writers add as many as they need, in the order they want.</p>
          <p className="hint">Make a block here first. Then add a field of the type “Blocks” to a page type, and choose which ones it can have.</p>
        </section>
      )}
    </div>
  );
}

function BlockForm({ site, sources, disabled, onEdit, group, index, onGone }: PanelProps & { group: FieldGroup; index: number; onGone: () => void }) {
  const [at, setAtField] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  // The name follows the title until someone chooses it, and never for a block that is used.
  const [follow, setFollow] = useState(!group.id && !group.title);
  const [before] = useState(group.id);
  // On its way, a name can be empty or that of another block. Then the fields are still those from before.
  const kept = useRef<Array<{ file: string; places: ReturnType<typeof usesOfGroup> }>>([]);
  if (group.id && sources.flatMap((s) => ownGroups(s.raw)).filter((g) => g.id === group.id).length === 1) {
    kept.current = sources.map((s) => ({ file: s.path, places: usesOfGroup(s.raw, group.id) }));
  }
  const uses = kept.current;
  const path = [FIELD_GROUPS, index];
  const fields = Array.isArray(group.fields) ? group.fields : [];
  const used = uses.reduce((n, u) => n + u.places.length, 0);
  const inPages = before ? site.pages.filter((p) => new RegExp(`fieldGroup["']?\\s*[:=]\\s*["']?${before.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*[,}]?\\s*$`, 'm').test(p.head)).length : 0;
  const rename = (id: string) => {
    onEdit((t) => setAt(t, [...path, 'id'], id));
    uses.filter((u) => u.places.length > 0).forEach((u) => onEdit((t) => u.places.reduce((x, place) => setAt(x, place, id), t), u.file));
  };
  const more = { taxonomies: site.config.customTaxonomy.map((t) => t.id), translated: languagesOf(site.config).length > 1 ? [] : undefined, disabled, onEdit };
  return (
    <section className="sheet entry" aria-label={group.title || group.id || 'New block'}>
      <div className="with-preview">
        <div className="stack">
          <div className="row top">
            <div className="grow pair">
              <Text label="Title" value={group.title} disabled={disabled} placeholder="Such as Quote" onChange={(v) => {
                onEdit((t) => setAt(t, [...path, 'title'], v));
                if (follow) {
                  rename(camel(v));
                }
              }} />
              <Text label="Name in the page" code value={group.id} disabled={disabled} hint={used > 0 ? `Used by ${used} ${used === 1 ? 'field' : 'fields'}, which follow.` : 'No field uses it yet.'} onChange={(v) => (setFollow(false), rename(v.trim()))} />
            </div>
            <button className="button" disabled={disabled} onClick={() => setRemoving(true)}>Delete…</button>
          </div>
          <Text label="Explanation" placeholder="Shown where a writer chooses a block" value={group.description} disabled={disabled} onChange={(v) => onEdit((t) => setAt(t, [...path, 'description'], v || undefined))} />
          {before && group.id !== before && inPages > 0 && <p className="notice">{inPages === 1 ? 'One page has' : `${inPages} pages have`} blocks named “{before}”. Those do not follow the new name, and can’t be filled in any more.</p>}
          <h3>Fields</h3>
          <FieldsEditor fields={fields} path={[...path, 'fields']} open={at} onOpen={setAtField} {...more} />
          <Extras value={group} known={KNOWN} />
        </div>
        {at !== null && fields[at] ? (
          <section key={at} className="form-preview" aria-label={fields[at].title || fields[at].name || 'New field'}>
            <div className="row"><h3 className="grow">{fields[at].title || fields[at].name || 'New field'}</h3><button className="button" onClick={() => setAtField(null)}>Done</button></div>
            <FieldForm field={fields[at]} path={[...path, 'fields', at]} siblings={fields.filter((_, n) => n !== at)} {...more} />
          </section>
        ) : <FormPreview site={site} fields={expandFields(fields, site.config)} />}
      </div>
      {removing && (
        <Confirm title={`Delete “${group.title || group.id || 'this block'}”?`} action="Delete" onClose={() => setRemoving(false)} onConfirm={async () => {
          sources.forEach((s) => usesOfGroup(s.raw, group.id).length > 0 && onEdit((t) => forgetGroup(t, group.id), s.path));
          onEdit((t) => setAt(t, path, undefined));
          onGone();
        }}>
          <p>{used === 0 ? 'No field uses it.' : `It is also taken off the ${used === 1 ? 'field that uses' : `${used} fields that use`} it.`}</p>
          {inPages > 0 && <p>{inPages === 1 ? 'One page has' : `${inPages} pages have`} such blocks. They stay in the page, but can’t be filled in any more.</p>}
        </Confirm>
      )}
    </section>
  );
}
