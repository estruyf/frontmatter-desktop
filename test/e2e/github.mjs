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
if (of('repo') !== ${JSON.stringify(repo)}) { console.error('Could not resolve to a Repository'); process.exit(1); }
if (args[1] === 'list') {
  console.log(JSON.stringify(pulls.filter((p) => p.branch === of('head')).map((p) => ({ ...p, headRefOid: p.state === 'OPEN' ? head(p.branch) : p.headRefOid }))));
} else if (args[1] === 'create') {
  const number = 11 + pulls.length, url = 'https://github.com/${repo}/pull/' + number;
  writeFileSync(store, JSON.stringify([...pulls, { number, url, branch: of('head'), base: of('base'), title: of('title'), body: of('body'), state: 'OPEN', headRefOid: head(of('head')), reviewDecision: '', latestReviews: [], reviews: [], comments: [], statusCheckRollup: [], mergeable: 'MERGEABLE' }]));
  console.log(url);
}
`, { mode: 0o755 });
  install();
  const change = (number, more) => write(read().map((p) => (p.number === number ? { ...p, ...more } : p)));
  return {
    env: { ...process.env, PATH: bin }, read, change, install,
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
