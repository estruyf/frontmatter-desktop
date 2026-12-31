import { CircleCheck } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

interface Props {
  title: string;
  children?: ReactNode;
  action: string;
  /** The dialog closes when this succeeds, and shows the reason when it doesn't. What it says
   *  when it is done is shown for a moment first. */
  onConfirm: () => Promise<void | string>;
  onClose: () => void;
}

/** Long enough to read one line. */
const SHOWN = 2000;

export function Confirm({ title, children, action, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  useEffect(() => ref.current?.showModal(), []);
  useEffect(() => {
    if (!said) {
      return;
    }
    const timer = setTimeout(() => ref.current?.close(), SHOWN);
    return () => clearTimeout(timer);
  }, [said]);
  return (
    // While it works it stays, or nobody would hear that it failed. A browser closes a dialog
    // anyway when Escape is pressed often enough, so then it is opened again.
    <dialog ref={ref} onCancel={(e) => working.current && e.preventDefault()} onClose={() => (working.current ? ref.current?.showModal() : onClose())} aria-label={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (said) {
            ref.current?.close();
            return;
          }
          setBusy(true);
          setError('');
          working.current = true;
          onConfirm().finally(() => (working.current = false)).then(
            (done) => (done ? setSaid(done) : ref.current?.close()),
            (x: Error) => (setError(x.message), setBusy(false)),
          );
        }}
      >
        <h2>{title}</h2>
        {said ? <p className="row" role="status"><CircleCheck size={18} className="confirmed" aria-hidden /> {said}</p> : children}
        {error && <p className="notice bad" role="alert">{error}</p>}
        <div className="row end">
          {!said && <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>}
          <button className="button primary" disabled={busy && !said}>{said ? 'Close' : busy ? 'Working…' : action}</button>
        </div>
      </form>
    </dialog>
  );
}
