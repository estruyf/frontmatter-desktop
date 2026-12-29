// Which AI tool works, with which model, how long it thinks and what it may do. The choice is
// kept for each tool, and is the same wherever AI helps.

import { useEffect } from 'react';
import { isBold } from '../core/ai';
import { useAi } from './ai';
import type { AiChoices, AiKind } from './api';

const LABELS: Record<AiKind, string> = { model: 'Model', level: 'Thinking', mode: 'Mode' };
export const listOf = (kind: AiKind) => ({ model: 'models', level: 'levels', mode: 'modes' } as const)[kind];

/** Some tools name a level the way they write it in a command: "xhigh". */
const shown = (name: string) => (name === 'xhigh' ? 'Extra high' : name.charAt(0).toUpperCase() + name.slice(1));

/** One list, with what is chosen now, also when the tool does not name that. */
export function AiSelect({ kind, choices, value, disabled, plain, onChoose }: { kind: AiKind; choices: AiChoices | undefined; value?: string; disabled?: boolean; /** Without a label above it. */ plain?: boolean; onChoose: (value: string) => void }) {
  if (!choices || choices.options.length < 2) {
    return null;
  }
  // A model can be typed. A level or mode that this model or tool does not have, is not used.
  const now = (kind === 'model' || choices.options.some((o) => o.id === value) ? value : '') || choices.current || '';
  const list = (
    <select aria-label={plain ? LABELS[kind] : undefined} title={choices.options.find((o) => o.id === now)?.description ?? LABELS[kind]} value={now} disabled={disabled} onChange={(e) => onChoose(e.target.value)}>
      {!choices.options.some((o) => o.id === now) && <option value={now}>{now || 'Its own choice'}</option>}
      {choices.options.map((o) => <option key={o.id} value={o.id}>{kind === 'level' ? shown(o.name) : o.name}</option>)}
    </select>
  );
  return plain ? list : <label className="field">{LABELS[kind]}{list}</label>;
}

/** Know what the tool in use lets someone choose, with the model that is chosen. */
export function useOffers() {
  const { state, load } = useAi();
  const [tool, model] = [state?.tool, state?.chosen.model];
  useEffect(() => {
    if (tool) {
      load();
    }
  }, [load, tool, model]);
}

/** `mode`: also what it may do. Only a chat does more than answer. */
export function AiPicker({ mode = false, tools = true, disabled }: { mode?: boolean; tools?: boolean; disabled?: boolean }) {
  const { state, offers, choose, problem } = useAi();
  useOffers();
  if (!state?.tool) {
    return null;
  }
  const there = state.tools.filter((t) => t.found);
  const { modes } = offers?.found ?? {};
  // One that does things without asking is chosen in a chat, each time again.
  const calm = modes && { ...modes, options: modes.options.filter((o) => !isBold(o)) };
  return (
    <div className="ai-picker" role="group" aria-label="AI tool and model">
      {tools && there.length > 1 && (
        <label className="field">AI tool
          <select value={state.tool} disabled={disabled} onChange={(e) => choose({ tool: e.target.value })}>{there.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        </label>
      )}
      <AiSelect kind="model" choices={offers?.found?.models} value={state.chosen.model} disabled={disabled} onChoose={(model) => choose({ model })} />
      <AiSelect kind="level" choices={offers?.found?.levels} value={state.chosen.level} disabled={disabled} onChoose={(level) => choose({ level })} />
      {mode && <AiSelect kind="mode" choices={calm} value={state.chosen.mode} disabled={disabled} onChoose={(m) => choose({ mode: m })} />}
      {!offers?.found && !offers?.problem && <p className="hint" role="status">Looking which models there are…</p>}
      {(problem || offers?.problem) && <p className="hint bad" role="alert">{problem || offers?.problem}</p>}
    </div>
  );
}
