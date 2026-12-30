import { Plus } from 'lucide-react';
import { imageSizes, type NamedSize, sizeText, USUAL_SIZES } from '../core/imageRules';
import { ItemButtons, Text } from './Form';

/** The sizes to choose from when someone resizes an image. */
export function SizesEditor({ value, disabled, onChange }: { value: unknown; disabled: boolean; onChange: (value: unknown) => void }) {
  const own = Array.isArray(value) ? (value as unknown[]).map((v) => (v && typeof v === 'object' ? v : { width: v }) as NamedSize) : null;
  const set = (i: number, change: Partial<Record<keyof NamedSize, unknown>>) =>
    onChange(own!.map((s, at) => (at === i ? Object.fromEntries(Object.entries({ ...s, ...change }).filter(([, v]) => v !== undefined)) : s)));
  const pixels = (v: string) => (Number(v) > 0 ? Number(v) : undefined);
  return (
    <div className="stack tight" role="group" aria-label="Sizes to choose from">
      <h3>Sizes to choose from</h3>
      <p className="hint">When you resize an image under Media. With only a width or a height it keeps its shape. With both, it is cut to exactly that.</p>
      {!own && <p>{USUAL_SIZES.map((s) => sizeText(s)).join(', ')}</p>}
      {own?.map((s, i) => (
        <div key={i} className="size-row">
          <Text label="Name" value={s.title} placeholder={imageSizes([s])?.[0] ? sizeText(imageSizes([s])![0]) : 'Such as Banner'} disabled={disabled} onChange={(v) => set(i, { title: v || undefined })} />
          <Text label="Width" type="number" value={s.width} disabled={disabled} onChange={(v) => set(i, { width: pixels(v) })} />
          <Text label="Height" type="number" value={s.height} disabled={disabled} onChange={(v) => set(i, { height: pixels(v) })} />
          <ItemButtons name={s.title || `size ${i + 1}`} index={i} count={own.length} disabled={disabled} onDelete={() => onChange(own.length > 1 ? own.filter((_, at) => at !== i) : undefined)} />
        </div>
      ))}
      <div className="row">
        {own ? <button type="button" className="button" disabled={disabled} onClick={() => onChange([...own, {}])}><Plus size={15} aria-hidden /> Add a size</button>
          : <button type="button" className="button" disabled={disabled} onClick={() => onChange([...USUAL_SIZES])}>Use your own sizes</button>}
      </div>
    </div>
  );
}
