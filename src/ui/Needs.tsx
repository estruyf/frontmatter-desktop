// What this computer needs for the app, and getting what is missing: shown when the app is
// opened for the first time, and from the first screen after that.

import { Check, CircleAlert, CircleDashed, ExternalLink } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { Need } from '../core/types';
import { getNeeds, installGit, setGitName, type SignIn, signInToGitHub } from './api';

const NAME: Record<Need['id'], string> = { git: 'Git', name: 'Your name', github: 'GitHub', node: 'Node.js' };
/** What it is for and what does not work without it, so that someone can tell whether they need it. */
const WHY: Record<Need['id'], [why: string, without: string]> = {
  git: ['Remembers every version of your pages, so you can look back and undo. It is also what puts your changes online.', 'Without it you can write and save, but not go back to an earlier version or publish.'],
  name: ['Git writes a name and email with every version, so it is clear who changed what.', 'Without them it makes something up, or refuses to keep a version.'],
  github: ['Most sites are kept on GitHub. Signing in lets the app get your site from there and send your changes back.', 'Not needed when your site is somewhere else, or only on this computer.'],
  node: ['Most site builders, such as Astro, run on it. The app uses it to show your real site while you write.', 'Without it, writing, publishing and your own scripts still work. Only the live site preview does not.'],
};
const GROUPS: Array<{ title: string; hint: string; ids: Array<Need['id']>; optional?: boolean }> = [
  { title: 'To keep versions and publish', hint: '', ids: ['git', 'name', 'github'] },
  { title: 'Optional', hint: 'Only if you want to see your site on this computer before it is online.', ids: ['node'], optional: true },
];
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="button" href={href} target="_blank" rel="noreferrer">{children} <ExternalLink size={13} aria-hidden /></a>;

/** What is on this computer, and a way to look again. */
function useNeeds() {
  const [items, setItems] = useState<Need[] | null>(null);
  const [mac, setMac] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const look = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const found = await getNeeds();
      setMac(found.platform === 'darwin');
      setItems(found.items);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => void look(), [look]);

  return { items, mac, busy, error, look };
}

function NeedsList({ items, mac, look }: Pick<ReturnType<typeof useNeeds>, 'items' | 'mac' | 'look'>) {
  return items && (
    <>
      {GROUPS.map((g) => (
          <section key={g.title} className="stack tight needs-group" aria-label={g.title}>
            <h2>{g.title}</h2>
            {g.hint && <p className="hint">{g.hint}</p>}
            <ul className="needs">
              {items.filter((n) => g.ids.includes(n.id)).map((n) => {
                const ready = n.state === 'ok' || n.state === 'key';
                return (
                  <li key={n.id} aria-label={NAME[n.id]}>
                    {ready ? <Check size={18} className="good" aria-label="Ready" /> : g.optional ? <CircleDashed size={18} className="muted" aria-label="Optional" /> : <CircleAlert size={18} className="warn" aria-label="Missing" />}
                    <div className="grow stack tight">
                      <span><strong>{NAME[n.id]}</strong> {n.version && <span className="muted">{n.version}</span>}</span>
                      <span className="hint">{WHY[n.id][0]}{!ready && ` ${WHY[n.id][1]}`}</span>
                      {n.id === 'git' && !ready && <GetGit mac={!!n.install} />}
                      {n.id === 'name' && (ready ? <span className="hint">{n.name} ({n.email})</span> : <Name need={n} onDone={look} />)}
                      {n.id === 'github' && n.state === 'ok' && <span className="hint">Git can sign in there.</span>}
                      {n.id === 'github' && n.state !== 'ok' && <GitHub need={n} mac={mac} onDone={look} />}
                      {n.id === 'node' && !ready && (
                        <>
                          {n.state === 'old' && <span className="hint">You have an older version, which can be enough for an older site. A new Astro site needs {n.wants} or newer.</span>}
                          <span><Out href="https://nodejs.org/en/download">Get Node.js</Out></span>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
    </>
  );
}

/** The same, as a part of the preferences. */
export function NeedsPart() {
  const needs = useNeeds();
  return (
    <section className="sheet entry stack" aria-label="This computer">
      <div className="row"><h2 className="grow">This computer</h2><button className="button" disabled={needs.busy} onClick={() => void needs.look()}>{needs.busy ? 'Checking…' : 'Check again'}</button></div>
      {needs.error && <div className="notice bad" role="alert">{needs.error}</div>}
      <NeedsList {...needs} />
    </section>
  );
}

export function Needs({ first, onDone }: { first: boolean; onDone: () => void }) {
  const needs = useNeeds();
  const { items, busy, error, look } = needs;
  const open = items?.filter((n) => n.id !== 'node' && n.state !== 'ok' && n.state !== 'key') ?? [];
  return (
    <main className="start">
      <h1>{first ? 'Welcome to Front Matter' : 'Check this computer'}</h1>
      <p className="lead">{!items ? 'Looking at what is on this computer…' : open.length === 0 ? 'Everything you need to write and publish is here.' : 'You can start writing right away. To publish, a few things are still missing, which you can get now or later.'}</p>
      {error && <div className="notice bad" role="alert">{error}</div>}
      <NeedsList {...needs} />
      {first && <p className="hint">You find this again under “App preferences”.</p>}
      <div className="row needs-actions">
        <button className="button primary" disabled={!items && !error} onClick={onDone}>{first ? 'Continue' : 'Done'}</button>
        <button className="button" disabled={busy} onClick={() => void look()}>{busy ? 'Checking…' : 'Check again'}</button>
      </div>
    </main>
  );
}

function GetGit({ mac }: { mac: boolean }) {
  const [said, setSaid] = useState('');
  if (!mac) {
    return <><span className="hint">Install it, then come back here.</span><span><Out href="https://git-scm.com/downloads">Get Git</Out></span></>;
  }
  return (
    <>
      <span className="hint">{said || 'Apple has it in its “command line developer tools”. That is a download that can take a while.'}</span>
      <span><button className="button" onClick={() => void installGit().then(() => setSaid('Follow the window from Apple. Choose “Check again” when it is done.'), (e: Error) => setSaid(e.message))}>Install Git</button></span>
    </>
  );
}

function Name({ need, onDone }: { need: Need; onDone: () => Promise<void> }) {
  const [name, setName] = useState(need.name ?? '');
  const [email, setEmail] = useState(need.email ?? '');
  const [error, setError] = useState('');
  return (
    <form className="stack tight" onSubmit={(e) => (e.preventDefault(), setError(''), void setGitName(name, email).then(onDone, (x: Error) => setError(x.message)))}>
      <div className="pair">
        <label className="field">Name<input value={name} required onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">Email<input type="email" value={email} required onChange={(e) => setEmail(e.target.value)} /></label>
      </div>
      <span className="hint">Kept in Git’s settings on this computer. If your site’s repository is public, others can see them there.</span>
      {error && <span className="hint bad" role="alert">{error}</span>}
      <span><button className="button">Save</button></span>
    </form>
  );
}

function GitHub({ need, mac, onDone }: { need: Need; mac: boolean; onDone: () => Promise<void> }) {
  const [at, setAt] = useState<SignIn | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const waiting = !!at?.code && !at.done;
  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = setInterval(() => void signInToGitHub.status().then((s) => {
      if (s.done) {
        setAt(null);
        setError(s.error);
        if (!s.error) {
          void onDone();
        }
      }
    }, () => {}), 1500);
    return () => clearInterval(timer);
  }, [waiting, onDone]);
  // Leaving this screen ends a sign-in that was not finished.
  useEffect(() => () => void signInToGitHub.stop().catch(() => {}), []);

  const begin = async () => {
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      const next = await signInToGitHub.start();
      setAt(next.code && !next.done ? next : null);
      setError(next.error || (next.code || next.done ? '' : 'GitHub did not answer. Check your connection and try again.'));
      if (next.done && !next.error) {
        await onDone();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {need.state === 'key' && <span className="hint">There is an SSH key on this computer. If GitHub knows it, use the address that starts with git@github.com, and you don’t have to sign in.</span>}
      {waiting ? (
        <div className="stack tight" role="status">
          <span>Enter this code on GitHub’s page:</span>
          <span className="row wrap">
            <code className="sign-in-code">{at.code}</code>
            <button className="button" onClick={() => void navigator.clipboard.writeText(at.code).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</button>
            <Out href={at.url}>Open GitHub</Out>
          </span>
          <span className="hint">This goes on by itself when you are done there. Only enter a code that you see here.</span>
        </div>
      ) : need.install ? (
        <span><button className="button" disabled={busy} onClick={() => void begin()}>{busy ? 'Asking GitHub…' : 'Sign in to GitHub'}</button></span>
      ) : (
        <>
          <span className="hint">Signing in goes through GitHub’s own command-line tool. Install it{mac ? ' (the “macOS” download on its page)' : ''}, then choose “Check again”.</span>
          <span><Out href="https://cli.github.com">Get GitHub’s tool</Out></span>
        </>
      )}
      {error && <span className="hint bad" role="alert">{error}</span>}
    </>
  );
}
