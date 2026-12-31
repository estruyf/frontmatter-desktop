import { AlertTriangle, CircleCheck, CircleX, Info } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Issue } from '../core/proof';
import type { Site } from '../core/types';
import { checkLinks } from './api';
import type { Finding, PageCheck } from './check';
import type { Proof } from './proof';

interface Props {
  site: Site;
  check: PageCheck | null;
  /** How the page is shown elsewhere. */
  share: { title: string; description: string; path: string; image: string | null };
  /** Spelling, grammar and style. Null when the text is not looked at. */
  proof: Proof | null;
  /** Show one in the text, with what it can be instead. */
  onIssue: (issue: Issue) => void;
  onJump: (at: NonNullable<Finding['at']>) => void;
  /** Show a field. */
  onField: (name: string) => void;
  /** Correct one. Absent when the page can't be changed. */
  onFix?: (name: string, value: unknown) => void;
  /** Have the AI tool look at the text. */
  review?: ReactNode;
  /** How the page and its page type differ. */
  children?: ReactNode;
}

const ICONS = { bad: CircleX, warn: AlertTriangle, info: Info };
const NAMES = { bad: 'Problem', warn: 'Worth a look', info: 'Good to know' };
/** Above the findings of each kind. */
const TITLES = { bad: 'Needs fixing', warn: 'Worth a look', info: 'Good to know' };
type State = 'ok' | 'gone' | 'unsure';

/** What could be better about the page, and how others will see it. */
export function CheckPanel({ site, check, share, proof, onIssue, onJump, onField, onFix, review, children }: Props) {
  const [links, setLinks] = useState<Record<string, State>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** The one that was clicked last. */
  const [shown, setShown] = useState('');
  const urls = check?.external ?? [];
  const waiting = urls.filter((l) => !links[l.url]);
  const ask = async (list: string[]) => {
    setBusy(true);
    setError('');
    try {
      const found = await checkLinks(list);
      setLinks((now) => ({ ...now, ...found }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // The site's settings can ask for this without a click: once, when the panel opens.
  const asked = useRef(false);
  useEffect(() => {
    if (site.config.health.external && !asked.current && urls.length > 0) {
      asked.current = true;
      void ask(urls.map((l) => l.url));
    }
  });
  if (!check) {
    return <p className="hint">This page could not be checked.</p>;
  }
  const findings: Finding[] = [
    ...urls.filter((l) => links[l.url] === 'gone').map((l): Finding => ({ level: 'bad', text: `This link no longer works: ${l.url}`, at: l.at })),
    ...check.findings,
  ];
  const unsure = urls.filter((l) => links[l.url] === 'unsure').length;
  const { reading, keywords } = check;
  return (
    <div className="stack check">
      <section className="stack" aria-label="Findings">
        {findings.length === 0 && !proof?.issues.length && <p className="row"><CircleCheck size={17} className="saved" aria-hidden /> Nothing to improve was found.</p>}
        {(['bad', 'warn', 'info'] as const).map((level) => {
          const group = findings.filter((f) => f.level === level);
          const Icon = ICONS[level];
          return group.length > 0 && (
            <div key={level} className="stack tight" role="group" aria-label={TITLES[level]}>
              <h3>{TITLES[level]} <span className="muted">{group.length}</span></h3>
              <ul>
                {group.map((f, i) => {
                  const inside = <><Icon size={16} role="img" aria-label={NAMES[level]} /><span>{f.text}</span></>;
                  const key = `${level} ${i} ${f.text}`;
                  return <li key={key} className={level}>{f.at || f.field ? <button title={f.at ? 'Show it in the text' : 'Go to this field'} aria-current={shown === key || undefined} onClick={() => (setShown(key), f.at ? onJump(f.at) : onField(f.field!))}>{inside}</button> : <div>{inside}</div>}
                    {f.fix && f.field && onFix && <p className="fix"><button className="button" onClick={() => onFix(f.field!, f.fix!.value)}>{f.fix.label}</button></p>}
                  </li>;
                })}
              </ul>
            </div>
          );
        })}
      </section>
      <Corrections proof={proof} onIssue={onIssue} />
      {review}
      {children}
      {(urls.length > 0) && (
        <section className="stack tight" aria-label="Links to other sites">
          <h3>Links to other sites</h3>
          <p className="hint" role="status">
            {busy ? 'Asking the other sites…' : waiting.length > 0 ? `${urls.length} ${urls.length === 1 ? 'link' : 'links'}. Checking them sends a request to each site.` : `${urls.length - unsure} of ${urls.length} checked.${unsure > 0 ? ` ${unsure} ${unsure === 1 ? 'site' : 'sites'} gave no clear answer.` : ''}`}
          </p>
          {error && <p className="notice bad" role="alert">{error}</p>}
          <div><button className="button" disabled={busy} onClick={() => void ask((waiting.length > 0 ? waiting : urls).map((l) => l.url))}>{waiting.length > 0 ? 'Check these links' : 'Check again'}</button></div>
        </section>
      )}
      {reading && (
        <section className="stack tight" aria-label="Reading">
          <h3>Reading</h3>
          <p><strong>{reading.score}</strong> of 100: {reading.label.toLowerCase()} to read, with {reading.wordsPerSentence} words in a sentence on average.</p>
          <p className="hint">This score is made for English. For another language, look at the length of the sentences only.</p>
        </section>
      )}
      {keywords.length > 0 && (
        <section className="stack tight" aria-label="Keywords">
          <h3>Keywords</h3>
          <ul>{keywords.map((k) => <li key={k.word} className={k.missing.length > 0 ? 'warn' : ''}><div>{k.missing.length > 0 ? <AlertTriangle size={16} aria-hidden /> : <CircleCheck size={16} aria-hidden />}<span><strong>{k.word}</strong> {k.missing.length > 0 ? `is not in the ${k.missing.join(', ')}.` : 'is everywhere it can be.'}</span></div></li>)}</ul>
        </section>
      )}
      <SharePreview site={site} {...share} />
    </div>
  );
}

/** What there is to correct in the text itself. */
function Corrections({ proof, onIssue }: Pick<Props, 'proof' | 'onIssue'>) {
  const [all, setAll] = useState(false);
  if (!proof || (proof.status === 'off' && proof.issues.length === 0)) {
    return null;
  }
  const { status, issues } = proof;
  return (
    <section className="stack tight" aria-label="Corrections">
      <h3>Corrections {issues.length > 0 && <span className="muted">{issues.length}</span>}</h3>
      {status === 'other' && issues.length === 0 && <p className="hint">Spelling and grammar are only for pages in English.</p>}
      {status === 'failed' && <p className="hint">The text could not be checked. It is tried again after your next change.</p>}
      {status === 'ready' && issues.length === 0 && <p className="row"><CircleCheck size={17} className="saved" aria-hidden /> Nothing to correct was found.</p>}
      <ul>
        {(all ? issues : issues.slice(0, 20)).map((issue) => {
          const Icon = issue.level === 'mistake' ? CircleX : Info;
          return <li key={`${issue.from} ${issue.to} ${issue.message}`} className={issue.level === 'mistake' ? 'bad' : 'info'}><button title="Show it in the text" onClick={() => onIssue(issue)}><Icon size={16} role="img" aria-label={issue.level === 'mistake' ? 'Mistake' : 'Can be better'} /><span>{issue.message}</span></button></li>;
        })}
      </ul>
      {!all && issues.length > 20 && <div><button className="button" onClick={() => setAll(true)}>Show all {issues.length}</button></div>}
    </section>
  );
}

const cut = (text: string, limit: number) => (limit > 0 && text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text);

/** About how the page looks in a search engine, and when someone shares it. */
function SharePreview({ site, title, description, path, image }: { site: Site } & Props['share']) {
  const { websiteHost, seo } = site.config;
  const host = websiteHost?.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return (
    <section className="stack tight" aria-label="How others see it">
      <h3>In a search engine</h3>
      <div className="share search">
        <span className="hint">{host ?? 'your-site.com'}{path.split('/').filter(Boolean).map((p) => ` › ${p}`).join('')}</span>
        <strong>{cut(title, seo.title) || 'No title yet'}</strong>
        <span>{cut(description, seo.description) || 'Without a description, a search engine picks a piece of the text.'}</span>
      </div>
      <h3>When someone shares it</h3>
      <div className="share card">
        {image ? <img src={image} alt="" /> : <span className="share-empty">No picture is set</span>}
        <span className="hint">{host ?? 'your-site.com'}</span>
        <strong>{title || 'No title yet'}</strong>
        {description && <span className="page-text">{description}</span>}
      </div>
      <p className="hint">Every service shows this a little differently, and your site decides which picture it passes on.{!host && ' Set the address of your site under Site settings → Basics to see it here.'}</p>
    </section>
  );
}
