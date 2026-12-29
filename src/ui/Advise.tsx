// "Set up with AI": suggestions for the settings of a site, to choose from one by one. The
// same in the setup of a new site and in its settings. Only in the desktop app.

import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Advice, advisePrompt, readAdvice, type Subject } from '../core/advise';
import { ownTypes, readSettings } from '../core/settings';
import type { Field } from '../core/types';
import { useAi } from './ai';
import { AiPicker } from './AiPicker';
import { type ApiError, askAi, type Ref } from './api';

const KINDS: Record<string, string> = {
  string: 'text', number: 'number', datetime: 'date', boolean: 'on or off', image: 'image', choice: 'choice', tags: 'tags', categories: 'categories', draft: 'draft switch', list: 'list', slug: 'end of the address', fields: 'group of fields',
};
const nameOf = (f: Pick<Field, 'title' | 'name'>) => f.title || f.name;

/** What a suggestion does, in words. */
function Says({ advice: a, titleOf, astro }: { advice: Advice; titleOf: (type: string, field: string) => string; astro: boolean }) {
  switch (a.do) {
    case 'addType':
      return <><strong>New page type “{a.type.name}”</strong><span className="hint">With {a.type.fields.map((f) => `${nameOf(f)} (${KINDS[f.type]})`).join(', ')}.</span></>;
    case 'changeType':
      return <strong>Pages of “{a.type}” are at /{a.previewPath}/…</strong>;
    case 'removeType':
      return <strong>Remove the page type “{a.type}”</strong>;
    case 'addField':
      return <><strong>New field “{nameOf(a.field)}” in “{a.type}”</strong><span className="hint">{KINDS[a.field.type]}{a.field.choices && `: ${choices(a.field)}`}{a.field.description && `. ${a.field.description}`}</span></>;
    case 'removeField':
      return <strong>Remove the field “{titleOf(a.type, a.name)}” from “{a.type}”</strong>;
    case 'changeField': {
      const { title, type, description, choices: options, required, multiple, default: usual, ...rest } = a.set;
      const parts = [
        title && `call it “${title}”`, type && `change the kind of field to ${KINDS[type]}`, options && `choose from ${choices({ choices: options })}`, description && `explain it: “${description}”`, required && 'it has to be filled in',
        multiple && 'more than one is possible', usual !== undefined && `start with “${usual === '{{now}}' ? 'now' : String(usual)}”`, rest.isPublishDate && 'it is the publishing date', rest.isModifiedDate && 'it is the date of the last change', rest.isPreviewImage && 'it is the picture on the card', rest.single && 'keep it on one line',
      ];
      return <><strong>Field “{titleOf(a.type, a.name)}” in “{a.type}”</strong><span className="hint">{sentence(parts)}</span></>;
    }
    case 'addFolder':
      return <><strong>{a.isNew ? 'New folder' : 'Folder'} “{a.title}”</strong><span className="page-path">{a.path}</span><span className="hint">For pages of the type {a.types.map((t) => `“${t}”`).join(' and ')}.{a.isNew && ' It is made with the first page in it.'}{a.isNew && astro && ' Your site shows it once it has a collection for it, in the code of the site.'}</span></>;
    case 'changeFolder':
      return <><strong>Folder {a.path}</strong><span className="hint">{sentence([a.title && `call it “${a.title}”`, a.types && `its pages get the type ${a.types.map((t) => `“${t}”`).join(' or ')}`])}</span></>;
    case 'address':
      return <strong>Address of your site: {a.value}</strong>;
    case 'images':
      return <strong>Images go in {a.value}</strong>;
    case 'terms':
      return <><strong>{a.list === 'tags' ? 'Tags' : 'Categories'} to choose from</strong><span className="hint">{a.values.join(', ')}.</span></>;
  }
}
const sentence = (parts: unknown[]) => {
  const all = parts.filter(Boolean).join('; ');
  return `${all.charAt(0).toUpperCase()}${all.slice(1)}.`;
};
const choices = ({ choices: all = [] }: Pick<Field, 'choices'>) => all.map((c) => (typeof c === 'string' ? c : c.title)).join(', ');

interface Props {
  /** The site or folder the question is about. */
  place: Ref;
  /** What to ask about, as it is now. Without the wish, which is typed here. */
  subject: Omit<Subject, 'wish'>;
  /** The ones that are ticked, each time that changes. */
  onChosen: (chosen: Advice[]) => void;
  /** Counts up when they were taken over, so that this starts again. */
  done?: number;
  children?: React.ReactNode;
}

export function Advise({ place, subject, onChosen, done = 0, children }: Props) {
  const { ready, state } = useAi();
  const [wish, setWish] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ list: Advice[]; left: number; types: ReturnType<typeof ownTypes> } | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState('');
  const asked = useRef(0);
  const empty = subject.info.folders.length === 0;
  const tool = state?.tools.find((t) => t.id === state.tool)?.name ?? 'your AI tool';
  useEffect(() => () => void asked.current++, []);
  useEffect(() => {
    if (done > 0) {
      setFound(null);
      setWish('');
    }
  }, [done]);
  if (!ready) {
    return null;
  }

  const choose = (list: Advice[], without: ReadonlySet<string>) => {
    setOff(without);
    onChosen(list.filter((a) => !without.has(a.id)));
  };
  const ask = async () => {
    const mine = ++asked.current;
    const about: Subject = { ...subject, wish };
    setBusy(true);
    setProblem('');
    setFound(null);
    choose([], new Set());
    try {
      const { text } = await askAi(place, advisePrompt(about), true);
      if (asked.current !== mine) {
        return;
      }
      const answer = readAdvice(text, about);
      if (answer) {
        setFound({ ...answer, types: about.sources.flatMap((s) => ownTypes(readSettings(s.text) ?? {})) });
        choose(answer.list, new Set());
      } else {
        setProblem(`${tool} gave an answer that can’t be used. Try again.`);
      }
    } catch (e) {
      if (asked.current === mine) {
        setProblem((e as ApiError).message);
      }
    }
    if (asked.current === mine) {
      setBusy(false);
    }
  };
  const titleOf = (type: string, name: string) => nameOf(found?.types.find((t) => t.name === type)?.fields?.find((f) => f.name === name) ?? { name });

  return (
    <section className="sheet entry stack advise" aria-label="Help from AI">
      <div>
        <h3><Sparkles size={16} aria-hidden /> {subject.first ? 'Set up with AI' : 'Improve with AI'}</h3>
        <p className="hint">{subject.first ? 'Let AI look at your site, and suggest clear names, the right fields and more. You choose what to use.' : 'Let AI compare these settings with your pages, or ask for something. You choose what to use.'}</p>
      </div>
      <label className="field">
        {empty ? 'What is your site about?' : 'Is there something you want?'}
        <textarea rows={2} value={wish} disabled={busy} placeholder={empty ? 'A food blog, with recipes and reviews of restaurants' : 'I also want to write about my talks'} onChange={(e) => setWish(e.target.value)} />
        <span className="hint">You can leave this empty. {tool} gets this, the names of your folders, and the fields of your pages with examples of what is in them. Not the text of your pages.</span>
      </label>
      <AiPicker disabled={busy} />
      <div className="row wrap">
        <button type="button" className="button" disabled={busy} onClick={() => void ask()}><Sparkles size={15} aria-hidden /> {busy ? 'Looking at your site…' : found ? 'Ask again' : 'Suggest settings'}</button>
        {busy && <><button type="button" className="ghost" onClick={() => (asked.current++, setBusy(false))}>Stop</button><span className="hint" role="status">This can take a minute or two.</span></>}
      </div>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      {found && found.list.length === 0 && <p role="status">{found.left > 0 ? 'Nothing that fits your site was suggested. Try again, or say what you want.' : 'All is fine as it is: there is nothing to improve.'}</p>}
      {found && found.list.length > 0 && (
        <>
          <div className="row wrap">
            <strong className="grow" role="status">{found.list.length - off.size} of {found.list.length} {found.list.length === 1 ? 'suggestion' : 'suggestions'} chosen</strong>
            <button type="button" className="link hint" onClick={() => choose(found.list, off.size > 0 ? new Set() : new Set(found.list.map((a) => a.id)))}>{off.size > 0 ? 'Choose all' : 'Choose none'}</button>
          </div>
          <ul className="choices" aria-label="Suggestions">
            {found.list.map((a) => (
              <li key={a.id}>
                <label>
                  <input type="checkbox" checked={!off.has(a.id)} onChange={() => choose(found.list, new Set(off.has(a.id) ? [...off].filter((x) => x !== a.id) : [...off, a.id]))} />
                  <span className="stack tight">
                    <Says advice={a} titleOf={titleOf} astro={subject.info.framework?.id === 'astro'} />
                    {a.why && <span className="hint why">{a.why}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {found.left > 0 && <p className="hint">{found.left} more did not fit your site, and {found.left === 1 ? 'is' : 'are'} left out.</p>}
          {children}
        </>
      )}
    </section>
  );
}
