// Fields for a text that is something special: an address, or a color.

import { ExternalLink, FileText, Search } from 'lucide-react';
import { useContext, useId, useMemo, useState } from 'react';
import { folderFor } from '../core/config';
import { previewPath } from '../core/create';
import { contentTypeFor } from '../core/fields';
import type { Site } from '../core/types';
import { matching, type Option } from './Combo';
import { summarise } from './ContentList';
import { FieldSiteContext } from './MoreFields';

interface Props {
  id: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}
const bare = (address: string) => address.replace(/[?#].*$/, '').replace(/(.)\/+$/, '$1');
const SHOWN = 8;

/** Every page that has an address, with that as the value. */
function addressesOf(site: Site, not: string): Array<Option & { path: string }> {
  const { config } = site;
  return site.pages.filter((p) => p.path !== not).flatMap((p) => {
    try {
      const { data, title } = summarise(p, site);
      return [{ path: p.path, label: title, value: previewPath(p.path, data, contentTypeFor(data, p.path, config), folderFor(p.path, config), config), hint: p.path }];
    } catch {
      // A page with fields that make no address.
      return [];
    }
  });
}

/** A web address: typed, pasted, or that of a page found by its title. */
export function AddressField({ id, value, disabled, onChange }: Props) {
  const at = useContext(FieldSiteContext);
  const list = useId();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(-1);
  const pages = useMemo(() => (at ? addressesOf(at.site, at.path) : []), [at]);
  const to = value.trim();
  const page = to.startsWith('/') ? pages.find((p) => bare(p.value) === bare(to)) : undefined;
  const elsewhere = /^https?:\/\/[^/]+/i.test(to);
  const found = open && !elsewhere ? matching(pages, to).slice(0, SHOWN) : [];
  const take = (o: Option) => {
    onChange(o.value);
    setOpen(false);
    setChosen(-1);
  };
  return (
    <div className="combo" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <div className="row tight">
        <input
          id={id} className="grow" inputMode="url" spellCheck={false} autoComplete="off" disabled={disabled} value={value}
          placeholder={at ? 'Paste a link, or type to find a page' : 'https://'}
          role={at ? 'combobox' : undefined} aria-expanded={at ? found.length > 0 : undefined} aria-controls={found.length > 0 ? list : undefined} aria-activedescendant={found[chosen] ? `${list}-${chosen}` : undefined}
          onChange={(e) => (onChange(e.target.value), setOpen(e.target.value.trim() !== ''), setChosen(-1))}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || found.length === 0) {
              return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setChosen(chosen < 0 && e.key === 'ArrowUp' ? found.length - 1 : (chosen + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
            } else if (e.key === 'Enter' && found[chosen]) {
              e.preventDefault();
              take(found[chosen]);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {!to && pages.length > 0 && !disabled && <button type="button" className="ghost" aria-label="Choose a page" title="Choose a page of this site" aria-expanded={open} onClick={() => (setOpen(!open), document.getElementById(id)?.focus())}><Search size={15} /></button>}
        {elsewhere && <a className="ghost" href={to} target="_blank" rel="noreferrer" aria-label="Open the link" title="Open the link"><ExternalLink size={15} /></a>}
        {page && at?.onOpen && <button type="button" className="ghost" aria-label={`Open “${page.label}”`} title="Open this page here" onClick={() => at.onOpen!(page.path)}><FileText size={15} /></button>}
      </div>
      {page && <p className="hint">{page.label}</p>}
      {found.length > 0 && (
        <div className="combo-list">
          <ul id={list} role="listbox" aria-label="Pages of this site">
            {found.map((o, i) => (
              <li key={o.path} id={`${list}-${i}`} role="option" aria-selected={i === chosen} onMouseDown={(e) => e.preventDefault()} onClick={() => take(o)}>
                <span className="grow">{o.label}<span className="page-path">{o.value}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The code of a color that is written in another way, such as `teal`. Empty when it is none, or when you can see through it. */
function codeOf(color: string): string {
  if (!color || !CSS.supports('color', color)) {
    return '';
  }
  const paint = document.createElement('canvas').getContext('2d');
  if (!paint) {
    return '';
  }
  paint.fillStyle = color;
  return /^#[\da-f]{6}$/i.test(paint.fillStyle) ? paint.fillStyle : '';
}

/** A color, picked or typed. What is typed stays as it is, also when it is a name. */
export function ColorField({ id, value, disabled, onChange }: Props) {
  const text = value.trim();
  const code = useMemo(() => codeOf(text), [text]);
  const shown = !!text && CSS.supports('color', text);
  return (
    <div className="row tight">
      <span className={shown ? 'color-box' : 'color-box none'} style={shown ? { background: text } : undefined}>
        <input type="color" aria-label="Pick a color" title="Pick a color" value={code || '#ffffff'} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      </span>
      <input id={id} className="grow" spellCheck={false} autoComplete="off" placeholder="#ff8800" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
