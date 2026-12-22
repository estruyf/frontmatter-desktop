import { ChevronLeft, ChevronRight } from 'lucide-react';
import { pageNumbers, type pageOf } from '../core/list';

interface Props {
  of: Omit<ReturnType<typeof pageOf>, 'items'>;
  onPage: (page: number) => void;
}

export function Pager({ of: { page, pages, from, to, total }, onPage }: Props) {
  if (pages === 1) {
    return null;
  }
  return (
    <nav className="pager" aria-label="Pages of the list">
      <span className="muted">{from}–{to} of {total}</span>
      <button aria-label="Previous page" disabled={page === 1} onClick={() => onPage(page - 1)}><ChevronLeft size={16} /></button>
      {pageNumbers(page, pages).map((n, i) =>
        n === null ? <span key={`gap ${i}`} aria-hidden="true">…</span> : <button key={n} aria-label={`Page ${n}`} aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>{n}</button>,
      )}
      <button aria-label="Next page" disabled={page === pages} onClick={() => onPage(page + 1)}><ChevronRight size={16} /></button>
    </nav>
  );
}
