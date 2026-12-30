import { useEffect, useState } from 'react';
import { type ApiError, getRepos, type Repo, type RepoList } from './api';
import { Start } from './Start';

/** The first screen, once it is known which sites were opened before. */
export function SitePicker({ onPick }: { onPick: (repo: Repo) => void }) {
  const [list, setList] = useState<RepoList | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = () => getRepos().then(setList, setError);
  useEffect(() => void load(), []);

  if (list) {
    return <Start list={list} onPick={onPick} onChange={load} />;
  }
  return (
    <main className="picker">
      <img src="/icon.svg" alt="" width={40} height={40} />
      {error ? <p className="notice bad" role="alert">{error.message}</p> : <p className="hint" role="status">Looking for your sites…</p>}
    </main>
  );
}
