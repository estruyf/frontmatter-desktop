// The site with the changes of a review, as the screen sees it. It runs apart from the own site.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Site } from '../core/types';
import type { Together } from '../core/review';
import { getReviewSite, openReviewSite, stopReviewSite, type Which } from './api';
import { stored } from './site';
import type { Running } from './SiteFrame';
import type { Line, RunSettings, Status } from './workspace';

type Answer = Status & Which & { head: string };

export interface ReviewSite extends Running {
  /** The version that runs. '' when none does. */
  head: string;
  /** `together`: what is in the other repositories for it. */
  start: (head: string, together: Together[]) => Promise<void>;
  stop: () => Promise<void>;
}

/** `watch`: someone looks at it. */
export function useReviewSite(site: Site, { part, number }: Which, watch: boolean): ReviewSite {
  const [status, setStatus] = useState<Answer | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const last = useRef(0);
  const turn = useRef(0);
  const latest = useRef(site);
  latest.current = site;

  const look = useCallback(async () => {
    const mine = turn.current;
    const { site: next } = await getReviewSite<Answer>(latest.current, last.current);
    if (turn.current !== mine) {
      return;
    }
    const here = next?.number === number && next.part === part ? next : null;
    setStatus(here);
    if (here) {
      last.current = here.last;
      if (here.lines.length > 0) {
        setLines((old) => [...old, ...here.lines.filter((l) => l.n > (old.at(-1)?.n ?? 0))].slice(-500));
      }
    }
  }, [part, number]);
  const busy = asking || status?.phase === 'installing' || status?.server.state === 'starting';
  useEffect(() => {
    let current = true;
    void (async () => {
      // Once in any case: it can still run from before.
      do {
        if (!document.hidden || busy) {
          await look().catch((e: Error) => current && setError(e.message));
        }
        await new Promise((r) => setTimeout(r, busy ? 700 : 4000));
      } while (current && watch);
    })();
    return () => {
      current = false;
    };
  }, [look, watch, busy]);

  const begin = () => {
    turn.current++;
    last.current = 0;
    setLines([]);
    setStatus(null);
    setError('');
  };
  const start = async (head: string, together: Together[]) => {
    const { config, owner, repo } = latest.current;
    const settings = stored<RunSettings>(`run:${owner}/${repo}`, { start: '', prepare: '' });
    begin();
    setAsking(true);
    try {
      await openReviewSite(latest.current, { part, number, head, together, root: config.root, start: settings.start || config.startCommand || '', prepare: settings.prepare, variables: settings.variables });
      await look();
    } finally {
      setAsking(false);
    }
  };
  const failed = status?.phase === 'failed' || status?.server.state === 'failed' || (status?.phase === 'ready' && !!status.server.error);
  return {
    status, lines, error, head: status?.head ?? '', start, open: async () => {},
    state: busy ? 'busy' : failed ? 'failed' : status?.server.state === 'running' ? 'running' : 'off',
    stop: async () => {
      begin();
      await stopReviewSite(latest.current).catch((e: Error) => setError(e.message));
    },
  };
}
