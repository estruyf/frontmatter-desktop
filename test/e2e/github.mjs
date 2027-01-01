// A stand-in for GitHub and its command-line tool: the pull requests are in a file, and the
// repository is a folder that Git reaches by its address at GitHub.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** In full: the stand-in runs with a PATH that has nothing but itself. */
const GIT = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();

/** `dir`: a folder for the tool. `remote`: the bare repository. `site`: the folder that publishes to it. */
export function fakeGitHub(dir, remote, site, { repo = 'acme/site' } = {}) {
  const address = `https://github.com/${repo}.git`;
  git(site, 'remote', 'set-url', 'origin', address);
  git(site, 'config', `url.${remote}.insteadOf`, address);
  const [bin, store] = [join(dir, 'bin'), join(dir, 'pulls.json')];
  mkdirSync(bin, { recursive: true });
  const read = () => (existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : []);
  const write = (pulls) => writeFileSync(store, JSON.stringify(pulls));
  const tool = join(bin, 'gh');
  const install = () => writeFileSync(tool, `#!${process.execPath}
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2), store = ${JSON.stringify(store)};
if (existsSync(${JSON.stringify(join(dir, 'signed-out'))})) { console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exit(4); }
const of = (name) => args[args.indexOf('--' + name) + 1];
const pulls = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : [];
const head = (b) => execFileSync(${JSON.stringify(GIT)}, ['rev-parse', 'refs/heads/' + b], { cwd: ${JSON.stringify(remote)}, encoding: 'utf8' }).trim();
const git = (...a) => execFileSync(${JSON.stringify(GIT)}, ['-c', 'user.name=Ann', '-c', 'user.email=ann@localhost', ...a], { cwd: ${JSON.stringify(remote)}, encoding: 'utf8' }).trim();
const write = (list) => writeFileSync(store, JSON.stringify(list));
const change = (number, more) => write(pulls.map((p) => (p.number === number ? { ...p, ...more } : p)));
/** As GitHub does, each has a name of its own for its last version. */
const shown = (p) => {
  const headRefOid = p.state === 'OPEN' ? head(p.branch) : p.headRefOid;
  git('update-ref', 'refs/pull/' + p.number + '/head', headRefOid);
  return { isDraft: false, isCrossRepository: false, updatedAt: '2026-12-30T10:00:00Z', mergeStateStatus: 'CLEAN', ...p, headRefOid, headRefName: p.branch, baseRefName: p.base, baseRefOid: head(p.base) };
};
const [what, to] = args;
if (what === 'api' && to === 'user') { console.log('ann'); process.exit(0); }
if (what === 'api') {
  const at = args.find((a) => a.startsWith('repos/')) || '';
  const [, number, part, first] = /^repos\\/[^/]+\\/[^/]+\\/pulls\\/(\\d+)\\/(comments|reviews)(?:\\/(\\d+)\\/replies)?/.exec(at.startsWith('repos/${repo}/') ? at : '') || [];
  const pull = pulls.find((p) => p.number === Number(number));
  if (!pull) { console.error('gh: Not Found (HTTP 404)'); process.exit(1); }
  const given = Object.fromEntries(args.filter((a, i) => /^-[fF]$/.test(args[i - 1])).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]));
  if (part === 'comments' && !args.includes('POST')) { console.log(JSON.stringify(pull.inline || [])); process.exit(0); }
  if (part === 'comments') {
    const inline = pull.inline || [];
    const about = first && inline.find((c) => c.id === Number(first));
    if (!about) {
      // Only what changed, and three lines around it.
      const left = given.side === 'LEFT';
      const hunks = [...git('diff', '-U3', pull.base + '...' + given.commit_id, '--', given.path).matchAll(/^@@ -(\\d+)(?:,(\\d+))? \\+(\\d+)(?:,(\\d+))? @@/gm)].map((m) => (left ? [m[1], m[2]] : [m[3], m[4]])).map(([at, n]) => [Number(at), Number(at) + Number(n ?? 1) - 1]);
      if (!args.includes('line=' + given.line) || args[args.indexOf('line=' + given.line) - 1] !== '-F' || !hunks.some(([a, b]) => given.line >= a && given.line <= b)) { console.error('gh: Validation Failed (HTTP 422)'); process.exit(1); }
    }
    const made = { id: 500 + inline.length, user: { login: 'ann' }, body: given.body, created_at: '2026-12-30T11:30:00Z', ...(about ? { path: about.path, line: about.line, side: about.side, in_reply_to_id: about.id } : { path: given.path, line: Number(given.line), side: given.side }) };
    change(pull.number, { inline: [...inline, made] });
    console.log('{}');
    process.exit(0);
  }
  if (pull.author.login === 'ann' && given.event !== 'COMMENT') { console.error('gh: Can not approve your own pull request (HTTP 422)'); process.exit(1); }
  const state = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' }[given.event];
  const said = { author: { login: 'ann' }, state, body: given.body, submittedAt: '2026-12-30T11:00:00Z', commit: given.commit_id };
  change(pull.number, { reviews: [...pull.reviews, said], ...(state !== 'COMMENTED' && { latestReviews: [...pull.latestReviews.filter((r) => r.author.login !== 'ann'), said] }) });
  console.log('{}');
  process.exit(0);
}
if ((what === 'repo' ? args[2] : of('repo')) !== ${JSON.stringify(repo)}) { console.error('Could not resolve to a Repository'); process.exit(1); }
if (what === 'repo') {
  console.log(JSON.stringify({ viewerPermission: existsSync(${JSON.stringify(join(dir, 'reader'))}) ? 'READ' : 'WRITE', mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: true, viewerDefaultMergeMethod: 'SQUASH' }));
} else if (to === 'list') {
  console.log(JSON.stringify(pulls.filter((p) => (!args.includes('--head') || p.branch === of('head')) && (of('state') === 'all' || p.state === 'OPEN')).map(shown)));
} else if (to === 'view') {
  const pull = pulls.find((p) => p.number === Number(args[2]));
  if (!pull) { console.error('GraphQL: Could not resolve to a PullRequest'); process.exit(1); }
  console.log(JSON.stringify(shown(pull)));
} else if (to === 'merge') {
  const pull = shown(pulls.find((p) => p.number === Number(args[2])));
  if (!args.includes('--squash') || of('match-head-commit') !== pull.headRefOid) { console.error('GraphQL: Head branch was modified. Review and try the merge again.'); process.exit(1); }
  const tree = git('merge-tree', '--write-tree', pull.base, pull.branch);
  git('update-ref', 'refs/heads/' + pull.base, git('commit-tree', tree, '-p', head(pull.base), '-m', pull.title));
  change(pull.number, { state: 'MERGED', headRefOid: pull.headRefOid });
} else if (to === 'create') {
  const number = 11 + pulls.length, url = 'https://github.com/${repo}/pull/' + number;
  write([...pulls, { number, url, author: { login: 'ann' }, branch: of('head'), base: of('base'), title: of('title'), body: of('body'), state: 'OPEN', headRefOid: head(of('head')), reviewDecision: '', latestReviews: [], reviewRequests: [], reviews: [], comments: [], statusCheckRollup: [], mergeable: 'MERGEABLE' }]);
  console.log(url);
}
`, { mode: 0o755 });
  install();
  const change = (number, more) => write(read().map((p) => (p.number === number ? { ...p, ...more } : p)));
  return {
    env: { ...process.env, PATH: bin }, read, change, install,
    /** Someone else opens one. `edit` changes a copy of the site. */
    open(branch, title, edit, more = {}) {
      const copy = join(dir, `open-${branch.replace(/\W/g, '-')}`);
      git(dir, 'clone', '-q', remote, copy);
      git(copy, 'checkout', '-q', '-b', branch);
      edit(copy);
      git(copy, 'add', '-A');
      git(copy, 'commit', '-q', '-m', title);
      git(copy, 'push', '-q', 'origin', branch);
      const [pulls, number] = [read(), 11 + read().length];
      write([...pulls, { number, url: `https://github.com/${repo}/pull/${number}`, author: { login: 'bo' }, branch, base: 'main', title, body: '', state: 'OPEN', headRefOid: '', reviewDecision: '', latestReviews: [], reviewRequests: [], reviews: [], comments: [], statusCheckRollup: [], mergeable: 'MERGEABLE', ...more }]);
      return { number, copy, again: (text) => (git(copy, 'add', '-A'), git(copy, 'commit', '-q', '-m', text), git(copy, 'push', '-q', 'origin', branch)) };
    },
    onlyReads: () => writeFileSync(join(dir, 'reader'), ''),
    signOut: () => writeFileSync(join(dir, 'signed-out'), ''),
    /** As the button on GitHub does, which puts everything in one new version. */
    squash(number) {
      const pull = read().find((p) => p.number === number);
      const copy = join(dir, `merge-${number}`);
      git(dir, 'clone', '-q', remote, copy);
      const head = git(copy, 'rev-parse', `origin/${pull.branch}`);
      git(copy, 'merge', '-q', '--squash', `origin/${pull.branch}`);
      git(copy, 'commit', '-q', '-m', pull.title);
      git(copy, 'push', '-q', 'origin', 'HEAD', `:${pull.branch}`);
      change(number, { state: 'MERGED', headRefOid: head });
    },
  };
}

/** GitHub with the site and its content in a repository each, `acme/site` and `acme/content`:
 *  one tool, which goes to the one that is asked for. */
export function fakeGitHubs(dir, site, { path = 'content', remotes }) {
  const own = fakeGitHub(join(dir, 'site'), remotes.site, site);
  const content = fakeGitHub(join(dir, 'content'), remotes.content, join(site, path), { repo: 'acme/content' });
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const to = args.some((a) => a === 'acme/content' || a.startsWith('repos/acme/content/')) ? 'content' : 'site';
process.exit(spawnSync(${JSON.stringify(dir)} + '/' + to + '/bin/gh', args, { stdio: 'inherit' }).status ?? 1);
`, { mode: 0o755 });
  return { ...own, env: { ...process.env, PATH: bin }, content };
}
