#!/usr/bin/env bash
# Prints what CHANGELOG.md says about a version: release-notes.sh <version>
# A release also gets the parts of its test versions, as most people come from the release before it.
# A test version without a part of its own gets what is under Unreleased.
set -euo pipefail

# The parts whose heading starts with this, without the headings.
section() {
  awk -v start="## [$1" '
    /^## \[/ { on = index($0, start) == 1; blank = seen = 0; next }
    on && !NF { blank = seen; next }
    on { if (blank) print ""; print; blank = 0; seen = 1 }
  ' CHANGELOG.md
}
notes="$(section "$1]")"
if [[ "$1" != *-* ]]; then
  notes="$notes"$'\n'"$(section "$1-beta.")"
elif [ -z "$notes" ] && [[ "$1" == *-beta.* ]]; then
  notes="$(section "Unreleased]")"
fi
printf '%s\n' "$notes"
