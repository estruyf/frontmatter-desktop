import { useEffect, useState } from 'react';
import { type Box, type ImageSize, middlePart, sizeOfPart, sizeText } from '../core/imageRules';
import { CropArea, type Size } from './CropArea';

/** An image with another shape than the field asks for: which part of it to use. */
export function CutStep({ file, size, onBack, onUse }: { file: File; size: ImageSize; onBack: () => void; onUse: (part: Box) => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [whole, setWhole] = useState<Size | null>(null);
  const [part, setPart] = useState<Box>({ x: 0, y: 0, w: 0, h: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  const out = whole && sizeOfPart(part, size);
  const use = async () => {
    setBusy(true);
    setError('');
    try {
      await onUse(part);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), void use())}>
      <h2>Choose the part to keep</h2>
      <p className="hint">This field asks for {sizeText(size)}, and “{file.name}” has another shape. Drag the box over the part you want.</p>
      {url && (
        <CropArea
          src={url}
          size={whole}
          box={part}
          shape={size.width! / size.height!}
          onError={() => setError('This image could not be opened.')}
          onSize={(s) => {
            setWhole(s);
            setPart(middlePart(s.w, s.h, size));
          }}
          onBox={setPart}
        />
      )}
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="row end">
        <span className="hint grow" role="status">{out && (out.width < size.width! ? `${sizeText(out)}: this part is too small for ${sizeText(size)}, and an image is not made larger.` : sizeText(out))}</span>
        <button type="button" className="button" disabled={busy} onClick={onBack}>Back</button>
        <button className="button primary" disabled={busy || !whole}>{busy ? 'Adding…' : 'Use this part'}</button>
      </div>
    </form>
  );
}
