import { type PointerEvent, type RefObject, useRef } from 'react';
import { type Box, fitBox } from '../core/imageRules';

export interface Size { w: number; h: number }

/** A picture with the part to keep on it, which can be dragged, or moved with the keyboard. */
export function CropArea({ src, picture, size, box, shape, onSize, onBox, onError }: {
  src: string;
  picture?: RefObject<HTMLImageElement | null>;
  /** Null until the picture is there. */
  size: Size | null;
  box: Box;
  /** Width divided by height, or 0 for any shape. */
  shape: number;
  onSize: (size: Size) => void;
  onBox: (box: Box) => void;
  onError: () => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ how: 'move' | 'size'; x: number; y: number; from: Box } | null>(null);
  const place = (e: PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * size!.w, y: ((e.clientY - r.top) / r.height) * size!.h };
  };
  const fit = (b: Box) => onBox(fitBox(b, size!.w, size!.h, shape));
  const start = (how: 'move' | 'size') => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { how, ...place(e), from: box };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) {
      return;
    }
    const at = place(e);
    const [dx, dy] = [at.x - d.x, at.y - d.y];
    fit(d.how === 'move' ? { ...d.from, x: d.from.x + dx, y: d.from.y + dy } : { ...d.from, w: Math.min(size!.w - d.from.x, d.from.w + dx), h: Math.min(size!.h - d.from.y, d.from.h + dy) });
  };
  const stop = () => (drag.current = null);
  const percent = (n: number, of: number) => `${(n / of) * 100}%`;
  return (
    <div className="crop-area">
      <div ref={area} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>
        <img ref={picture} src={src} alt="" draggable={false} onError={onError} onLoad={(e) => onSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
        {size && (
          <div
            className="crop-box"
            role="group"
            tabIndex={0}
            aria-label="The part to keep. Move it with the arrow keys, and change its size with Shift and the arrow keys."
            style={{ left: percent(box.x, size.w), top: percent(box.y, size.h), width: percent(box.w, size.w), height: percent(box.h, size.h) }}
            onPointerDown={start('move')}
            onKeyDown={(e) => {
              const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
              if (by) {
                e.preventDefault();
                const step = Math.max(1, Math.round(size.w / 100));
                const [dx, dy] = by.map((n) => n * step);
                // With a shape, the height follows the width.
                fit(e.shiftKey ? { ...box, w: box.w + (shape ? dx || dy : dx), h: box.h + dy } : { ...box, x: box.x + dx, y: box.y + dy });
              }
            }}
          >
            <span className="crop-handle" onPointerDown={start('size')} />
          </div>
        )}
      </div>
    </div>
  );
}
