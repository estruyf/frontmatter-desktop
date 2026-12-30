# Front Matter, the desktop app

How the app works, its folders and its checks: [docs/development.md](docs/development.md). Releasing it: [desktop/RELEASING.md](desktop/RELEASING.md).

## Keep the changelog up to date

[CHANGELOG.md](CHANGELOG.md) says which change is in which release. Update it as part of every change, without being asked:

- **Add what people notice** under `## [Unreleased]`, in the same commit as the change: something new, something that works differently, or a repair. Leave out what nobody using the app sees, such as refactoring, tests and build work.
- **Write it for people who use the app**, in plain words, like the entries that are there. Add to the entry of a feature when it is already under Unreleased, instead of writing a second one.
- **Don't add to a version that is out.** Its part stays as it was released. A later change to the same feature is a new entry under Unreleased.
- **Check first whether a version came out.** Compare the headings with `git tag --sort=-creatordate` (after `git fetch --tags`). Does the newest tag have no part yet? Give it one, `## [X.Y.Z] - YYYY-MM-DD` with the date of the release, and move what was in it there: `git show <tag>:CHANGELOG.md` shows what was under Unreleased at that moment. Test versions such as `0.2.0-beta.1` get their own part too.
- **When preparing a release**, follow the steps in RELEASING.md. The notes of a release are made from its part and those of its test versions.
