import { type ReactNode, useEffect, useRef, useState } from 'react';

interface Props {
  title: string;
  children?: ReactNode;
  action: string;
  /** The dialog closes when this succeeds, and shows the reason when it doesn't. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export function Confirm({ title, children, action, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          onConfirm().then(
            () => ref.current?.close(),
            (x: Error) => (setError(x.message), setBusy(false)),
          );
        }}
      >
        <h2>{title}</h2>
        {children}
        {error && <p className="notice bad" role="alert">{error}</p>}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary" disabled={busy}>{busy ? 'Working…' : action}</button>
        </div>
      </form>
    </dialog>
  );
}
