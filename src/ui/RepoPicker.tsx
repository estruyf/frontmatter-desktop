import { ChevronRight, Lock, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type ApiError, getRepos, type Repo, type RepoList, signOut } from './api';
import { Start } from './Start';

export function RepoPicker({ onPick }: { onPick: (repo: Repo) => void }) {
  const [list, setList] = useState<RepoList | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    getRepos().then(setList, setError);
  }, []);

  if (list?.local) {
    return <Start list={list} onPick={onPick} onChange={() => getRepos().then(setList, setError)} />;
  }
  const shown = list?.repos.filter((r) => `${r.owner}/${r.name}`.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  return (
    <main className="picker">
      <img src="/icon.svg" alt="" width={40} height={40} />
      <h1>Which site do you want to edit?</h1>
      {error && (
        <div className="notice bad" role="alert">
          {error.message} {error.status === 401 && <a href="/api/auth/login">Sign in again</a>}
        </div>
      )}
      {!list && !error && <p className="hint" role="status">Loading your repositories…</p>}
      {list && list.repos.length === 0 && (
        <>
          <p>{list.installed ? 'The app has no access to any repository yet.' : 'First give the app access to the repository of your site. You can pick just that one.'}</p>
          <a className="button primary" href={list.installUrl}>Choose repositories on GitHub</a>
        </>
      )}
      {list && list.repos.length > 0 && (
        <>
          <input type="search" aria-label="Search repositories" placeholder="Search repositories" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
          <ul className="repos">
            {shown.map((r) => (
              <li key={`${r.owner}/${r.name}`}>
                <button onClick={() => onPick(r)}>
                  <span className="grow"><span className="muted">{r.owner}/</span><strong>{r.name}</strong></span>
                  {!r.canPush && <span className="pill">Read only</span>}
                  {r.private && <Lock size={14} aria-label="Private" />}
                  <ChevronRight size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="hint">No repository matches “{search}”.</p>}
          <a className="hint row" href={list.installUrl}><Plus size={14} /> Add another repository</a>
        </>
      )}
      {list && <p className="hint">Signed in as {list.user.login}. <button className="link" onClick={() => void signOut()}>Sign out</button></p>}
    </main>
  );
}
