import { Plus, X } from 'lucide-react';
import { createContext, type ReactNode, useLayoutEffect, useRef } from 'react';
import { Boundary } from './Boundary';
import { offerInMenu } from './menu';

interface Tab {
  path: string;
  title: string;
  unsaved: boolean;
  /** Changes that are not online yet. */
  waiting: boolean;
}
interface Props {
  tabs: Tab[];
  shown?: string;
  onShow: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOthers: (path: string) => void;
  /** Only while a page is shown to put it next to. */
  onBeside?: (path: string) => void;
  /** Choose another page to open. */
  onMore: () => void;
}
const inView = (tab: HTMLElement | null) => tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

/** The pages that are open. */
export function PageTabs({ tabs, shown, onShow, onClose, onCloseOthers, onBeside, onMore }: Props) {
  return (
    <nav className="page-tabs" aria-label="Open pages">
      {tabs.map((t) => (
        <div
          key={t.path}
          ref={t.path === shown ? inView : undefined}
          className={t.path === shown ? 'page-tab shown' : 'page-tab'}
          // The middle button closes a tab, as in a browser.
          onAuxClick={(e) => e.button === 1 && onClose(t.path)}
          onContextMenu={() => {
            if (onBeside && t.path !== shown) {
              offerInMenu('Open beside', () => onBeside(t.path));
            }
            offerInMenu('Close tab', () => onClose(t.path));
            if (tabs.length > 1) {
              offerInMenu('Close other tabs', () => onCloseOthers(t.path));
            }
          }}
        >
          <button className="page-tab-name" aria-current={t.path === shown ? 'page' : undefined} title={t.path} onClick={() => onShow(t.path)}>
            <span>{t.title}</span>
            {t.unsaved ? <span className="dot unsaved" role="img" aria-label="Unsaved changes" title="Unsaved changes" /> : t.waiting && <span className="dot waiting" role="img" aria-label="Not online yet" title="Not online yet" />}
          </button>
          <button className="ghost" aria-label={`Close ${t.title}`} title="Close. Changes you did not save are kept." onClick={() => onClose(t.path)}><X size={14} /></button>
        </div>
      ))}
      <button className="ghost page-tab-more" aria-label="Open a page" title="Open another page in a tab" onClick={onMore}><Plus size={16} /></button>
    </nav>
  );
}

/** Whether what is asked from here is in the tab that is shown. */
export const InSight = createContext(true);

/** A page that stays as it is while another one is shown: where it was scrolled to, what can be
 *  undone, its chat. It is not drawn again until it is shown, so many tabs don't slow the typing. */
export function TabPage({ shown, children }: { shown: boolean; children: ReactNode }) {
  const drawn = useRef<ReactNode>(null);
  if (shown) {
    drawn.current = children;
  }
  const box = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  const focused = useRef<HTMLElement | null>(null);
  const before = useRef(false);
  useLayoutEffect(() => {
    if (!shown) {
      return;
    }
    if (before.current) {
      if (focused.current?.isConnected) {
        focused.current.focus({ preventScroll: true });
      }
      scrollTo(0, scrolled.current);
    }
    before.current = true;
    const keep = () => {
      scrolled.current = scrollY;
    };
    addEventListener('scroll', keep, { passive: true });
    return () => removeEventListener('scroll', keep);
  }, [shown]);
  return (
    <div ref={box} className="tab-page" hidden={!shown} onFocus={({ target }) => {
      focused.current = target.matches('.cm-content, input, textarea') ? target : null;
    }}>
      <InSight.Provider value={shown}><Boundary>{drawn.current}</Boundary></InSight.Provider>
    </div>
  );
}
