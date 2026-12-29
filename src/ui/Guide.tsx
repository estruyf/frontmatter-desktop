// The first things to try with a site in the desktop app. Each goes away when it is done.

import { Check, X } from 'lucide-react';
import { useState } from 'react';
import type { GitState } from '../core/types';
import { useAi } from './ai';
import { store, stored } from './site';

type Step = 'write' | 'see' | 'ai' | 'publish';
interface Props {
  id: string;
  wrote: boolean;
  running: boolean;
  git: GitState | null;
  onWrite: () => void;
  onSee: () => void;
  onAi: () => void;
  onPublish: () => void;
}

export function Guide({ id, wrote, running, git, onWrite, onSee, onAi, onPublish }: Props) {
  const key = `guide:${id}`;
  const [seen, setSeen] = useState(() => stored<{ closed?: boolean; done: Step[] }>(key, { done: [] }));
  const { state } = useAi();
  const keep = (next: typeof seen) => (setSeen(next), store(key, next));
  const did = (step: Step, act: () => void) => () => (keep({ ...seen, done: [...new Set([...seen.done, step])] }), act());
  const steps: Array<[Step, string, string, string, () => void, boolean]> = [
    ['write', 'Write something', 'Open a page, change it, and save. Or make a new one.', 'Open a page', onWrite, wrote],
    ['see', 'See your site before anyone else does', 'It runs on this computer. Nothing goes online.', 'Open the preview', onSee, running],
    ...(state ? [['ai', 'Choose an AI assistant', 'For titles, descriptions, and a chat next to your page.', 'Choose', onAi, false] as [Step, string, string, string, () => void, boolean]] : []),
    ...(git?.git && git.repos.some((r) => r.remote) ? [['publish', 'Put your changes online', 'Everything is saved on this computer first. Visitors see it after you publish.', 'Review and publish', onPublish, false] as [Step, string, string, string, () => void, boolean]] : []),
  ];
  const done = (step: Step, itself: boolean) => itself || seen.done.includes(step);
  if (seen.closed || steps.every(([step, , , , , itself]) => done(step, itself))) {
    return null;
  }
  const next = steps.find(([step, , , , , itself]) => !done(step, itself))?.[0];
  return (
    <section className="guide" aria-label="Getting started">
      <div className="row"><h2>Getting to know Front Matter</h2><span className="hint grow">{steps.filter(([step, , , , , itself]) => done(step, itself)).length} of {steps.length} done</span><button className="ghost hint" onClick={() => keep({ ...seen, closed: true })}><X size={14} aria-hidden /> Hide</button></div>
      <ol>
        {steps.map(([step, title, text, action, act, itself]) => {
          const ready = done(step, itself);
          return (
            <li key={step} className={ready ? 'done' : step === next ? 'next' : undefined}>
              <span className="mark">{ready && <Check size={14} aria-label="Done:" />}</span>
              <span className="grow"><strong>{title}</strong>{!ready && <span className="hint">{text}</span>}</span>
              <button className={ready ? 'link hint' : step === next ? 'button accent' : 'link'} onClick={did(step, act)}>{action}</button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
