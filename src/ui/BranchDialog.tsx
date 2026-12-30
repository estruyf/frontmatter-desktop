// Moving the folder of a site to another branch, or making one: a version of the site on the side.

import { useEffect, useState } from 'react';
import { branchName, branchProblem } from '../core/branches';
import type { BranchList, GitState, Site } from '../core/types';
import { getBranches, switchBranch } from './api';
import { Confirm } from './Confirm';
import { count } from './sync';

const NEW = '\0new';
/** From here on it is quicker to type than to look. */
const MANY = 8;

interface Props {
  site: Site;
  git: GitState | null;
  /** Something that was typed is not saved. It belongs to this branch. */
  unsaved: boolean;
  onSwitched: (state: GitState) => void;
  onClose: () => void;
}

export function BranchDialog({ site, git, unsaved, onSwitched, onClose }: Props) {
  const [lists, setLists] = useState<BranchList[] | null>(null);
  const [problem, setProblem] = useState('');
  const [part, setPart] = useState('');
  const [picked, setPicked] = useState('');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [stay, setStay] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let current = true;
    // First what is known here, then also what is new where it publishes to.
    getBranches(site).then((l) => current && setLists((now) => now ?? l), (e: Error) => current && setProblem(e.message));
    getBranches(site, true).then((l) => current && setLists(l), () => {});
    return () => {
      current = false;
    };
  }, [site]);

  const list = lists?.find((l) => l.path === part);
  const branches = list?.branches ?? [];
  const repo = git?.repos.find((r) => r.path === part);
  const changes = repo?.changes.filter((c) => c.state !== 'folder').length ?? 0;
  const here = list?.current ?? '';
  const words = search.trim().toLowerCase();
  const shown = branches.filter((b) => b.name.toLowerCase().includes(words) || b.name === picked);
  const fresh = picked === NEW;
  const name = branchName(typed);
  const wrong = typed.trim() ? branchProblem(name, branches.map((b) => b.name)) : '';
  const rules = site.config.git;
  const mayStay = !!here && !rules.disabledBranches.includes(here);
  const mustSay = rules.requiresCommitMessage.includes(here);
  const choose = (to: string) => (setPart(to), setPicked(''), setSearch(''), setStay(false));

  return (
    <Confirm
      title="Branches"
      action={fresh ? 'Make and switch' : 'Switch'}
      onClose={onClose}
      onConfirm={async () => {
        if (unsaved) {
          throw new Error('Save your changes first, or undo them.');
        }
        if (!list || !picked || picked === here) {
          throw new Error('Choose another branch first.');
        }
        if (fresh && (!name || wrong)) {
          throw new Error(wrong || 'Give the new branch a name.');
        }
        const keep = stay && changes > 0;
        if (keep && mustSay && !message.trim()) {
          throw new Error('Say what you changed first.');
        }
        onSwitched(await switchBranch(site, { path: part, name: fresh ? name : picked, create: fresh, keep: keep ? message : null }));
      }}
    >
      <p>A branch is a version of your site on the side. Work on something big there, while {list?.base ? `“${list.base}”` : 'the rest'} stays as it is.</p>
      {unsaved && <p className="notice" role="note">Something is not saved yet. Save it first, or undo it.</p>}
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      {lists && lists.length > 1 && (
        <>
          <label className="field">Of<select value={part} onChange={(e) => choose(e.target.value)}>{lists.map((l) => <option key={l.path} value={l.path}>{l.path || 'The site itself'}</option>)}</select></label>
          <p className="hint">{part ? `“${part}”` : 'The site'} has branches of its own. {part ? 'The rest of the site stays' : lists.filter((l) => l.path).map((l) => `“${l.path}”`).join(' and ') + (lists.length > 2 ? ' stay' : ' stays')} on the branch it is on.</p>
        </>
      )}
      {!lists && !problem && <p role="status">Looking for branches…</p>}
      {list && (
        <>
          {branches.length > MANY && <input type="search" aria-label="Search branches" placeholder="Search branches" value={search} onChange={(e) => setSearch(e.target.value)} />}
          <div className="branches" role="radiogroup" aria-label="Branch">
            {shown.map((b) => (
              <label key={b.name} title={b.name}>
                <input type="radio" name="branch" checked={(picked || here) === b.name} onChange={() => setPicked(b.name)} />
                <strong>{b.name}</strong>
                <span className="hint">{b.name === here ? 'You are here' : !b.here ? 'Not on this computer yet' : !b.online && repo?.remote ? 'Only on this computer' : new Date(b.at).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
              </label>
            ))}
            <label><input type="radio" name="branch" checked={fresh} onChange={() => setPicked(NEW)} /> <strong>New branch…</strong></label>
          </div>
          {fresh && (
            <div className="stack tight">
              <label className="field">Name<input value={typed} placeholder="Such as summer redesign" autoFocus spellCheck={false} onChange={(e) => setTyped(e.target.value)} /></label>
              {wrong ? <p className="hint bad" role="alert">{wrong}</p> : <p className="hint">{name && name !== typed ? <>It will be called <code>{name}</code>. </> : ''}It starts as a copy of {here ? `“${here}”` : 'what is here now'}.</p>}
            </div>
          )}
          {changes > 0 && picked !== '' && picked !== here && (
            <fieldset className="stack tight">
              <legend>You have {count(changes, 'change')} not in any version yet</legend>
              <label className="row"><input type="radio" name="changes" checked={!stay} onChange={() => setStay(false)} /> Take {changes === 1 ? 'it' : 'them'} along</label>
              {mayStay && <label className="row"><input type="radio" name="changes" checked={stay} onChange={() => setStay(true)} /> Keep {changes === 1 ? 'it' : 'them'} on “{here}”, as a version</label>}
              {stay && <label className="field">What did you change?{mustSay ? ' *' : ''}<input value={message} placeholder={mustSay ? '' : rules.commitMessage} onChange={(e) => setMessage(e.target.value)} /></label>}
            </fieldset>
          )}
        </>
      )}
    </Confirm>
  );
}
