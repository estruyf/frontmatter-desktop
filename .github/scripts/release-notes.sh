#!/usr/bin/env bash
# Prints what CHANGELOG.md says about a version: release-notes.sh <version>
# A test version has no part of its own, so it gets what is under Unreleased.
set -euo pipefail

section() {
  awk -v v="$1" '
    index($0, "## [" v "]") == 1 { on = 1; next }
    on && /^## \[/ { exit }
    on && (seen || NF) { seen = 1; print }
  ' CHANGELOG.md
}
notes="$(section "$1")"
if [ -z "$notes" ] && [[ "$1" == *-beta.* ]]; then
  notes="$(section Unreleased)"
fi
printf '%s\n' "$notes"
