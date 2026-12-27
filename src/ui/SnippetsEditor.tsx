import { Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { renameKey, setAt } from '../core/jsonc';
import { ownSnippets, snippetFrom, SNIPPETS } from '../core/settings';
import { renderSnippet, snippetDefaults, snippetFields } from '../core/snippets';
import type { Snippet } from '../core/types';
import { FieldsEditor } from './FieldsEditor';
import { Extras, ItemButtons, Switch, Text } from './Form';
import type { PanelProps } from './TypesEditor';

const KNOWN = ['description', 'body', 'fields', 'isMediaSnippet'];

export function SnippetsEditor({ raw, elsewhere, disabled, onEdit }: PanelProps) {
  const own = ownSnippets(raw);
  const names = Object.keys(own);
  // By name: a name such as “2” moves to the front, so a place in the list says nothing.
  const [selected, setSelected] = useState('');
  const name = names.includes(selected) ? selected : names[0];
  /** Another snippet gets another form; the same one keeps it while it is renamed. */
  const [form, setForm] = useState(0);
  const show = (n: string) => (setSelected(n), setForm((x) => x + 1));
  const add = () => {
    let title = 'New snippet';
    for (let i = 2; names.includes(title); i++) {
      title = `New snippet ${i}`;
    }
    onEdit((t) => setAt(t, [SNIPPETS, title], { description: '', body: ['> [[&selection]]'], fields: [{ name: 'selection', title: 'Text', type: 'string', default: 'FM_SELECTED_TEXT' }] }));
    show(title);
  };
  return (
    <div className="data">
      <div>
        <ul className="entries" aria-label="Snippets">
          {names.map((n) => <li key={n}><button aria-pressed={n === name} onClick={() => show(n)}>{n}</button></li>)}
        </ul>
        <button className="button" disabled={disabled} onClick={add}><Plus size={14} /> Add</button>
        {elsewhere.snippets.length > 0 && (
          <div className="elsewhere"><p className="hint"><Lock size={12} /> In other settings files:</p><ul className="hint">{elsewhere.snippets.map((s) => <li key={s.title}>{s.title}</li>)}</ul></div>
        )}
      </div>
      {name !== undefined
        ? <SnippetForm key={`${form} ${name === selected}`} name={name} others={names.filter((n) => n !== name)} snippet={snippetFrom(raw, name)} raw={own[name]} disabled={disabled} onEdit={onEdit} onRenamed={setSelected} onGone={() => show(names[names.indexOf(name) + 1] ?? names[names.indexOf(name) - 1] ?? '')} />
        : <p className="hint">Snippets are pieces of text to insert while writing, such as a tip, a video or a shortcode.</p>}
    </div>
  );
}

function SnippetForm({ name, others, snippet, raw, disabled, onEdit, onRenamed, onGone }: { name: string; others: string[]; snippet: Snippet; raw: object; disabled: boolean; onEdit: PanelProps['onEdit']; onRenamed: (name: string) => void; onGone: () => void }) {
  // Two snippets can't have the same name, so typing one that is taken waits.
  const [title, setTitle] = useState(name);
  const path = [SNIPPETS, name];
  const problem = !title.trim() ? 'A snippet needs a name.' : others.includes(title) ? 'There already is a snippet with this name.' : '';
  let result: string | null = null;
  let missing: string[] = [];
  try {
    result = renderSnippet(snippet, snippetDefaults(snippet, 'The selected text'));
    missing = snippetFields(snippet).map((f) => f.name).filter((n) => !snippet.fields.some((f) => f.name === n) && n !== 'mediaUrl');
  } catch {
    // Said below.
  }
  return (
    <section className="sheet entry stack" aria-label={name}>
      <div className="row end"><ItemButtons name="snippet" index={0} count={1} disabled={disabled} onDelete={() => (onEdit((t) => setAt(t, path, undefined)), onGone())} /></div>
      <div className="pair">
        <Text
          label="Name"
          value={title}
          disabled={disabled}
          hint={problem && <span className="bad">{problem}</span>}
          onChange={(v) => {
            setTitle(v);
            if (v.trim() && !others.includes(v)) {
              onRenamed(v);
              onEdit((t) => renameKey(t, path, v));
            }
          }}
        />
        <Text label="Explanation" value={snippet.description} disabled={disabled} onChange={(v) => onEdit((t) => setAt(t, [...path, 'description'], v || undefined))} />
      </div>
      <Text
        label="Text"
        long
        code
        value={snippet.body}
        disabled={disabled}
        hint={<>Placeholders go in double brackets: <code>[[caption]]</code> for a text, <code>[[&amp;mediaUrl]]</code> to keep characters such as &amp; as they are.</>}
        onChange={(v) => onEdit((t) => setAt(t, [...path, 'body'], v.includes('\n') || Array.isArray((raw as { body?: unknown }).body) ? v.split('\n') : v))}
      />
      <div className="field"><span className="label">Result</span>{result === null ? <p className="notice bad">A placeholder is not closed.</p> : <pre className="result">{result}</pre>}</div>
      <Switch label="For images and videos" hint="Offered when you add one to a page. mediaUrl, title, alt and caption are filled in." checked={!!snippet.isMediaSnippet} disabled={disabled} onChange={(on) => onEdit((t) => setAt(t, [...path, 'isMediaSnippet'], on || undefined))} />
      <h3>Placeholders</h3>
      {missing.length > 0 && <p className="hint">{missing.join(', ')}: asked for as a line of text. Add a field with the same placeholder for a choice or a longer text.</p>}
      <FieldsEditor fields={snippet.fields} path={[...path, 'fields']} only={['string', 'choice']} label="Placeholders" taxonomies={[]} disabled={disabled} onEdit={onEdit} />
      <Extras value={raw} known={KNOWN} />
    </section>
  );
}
