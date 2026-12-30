#!/usr/bin/env bash
# Checks where a release comes from, after release-version.sh. Reads TAG, FEED, VERSION and SHA.
#
# A release is a commit on main. A test version (FEED=beta) is one on dev, of a version that is not
# released yet: the ones who test get the newest of both.
set -euo pipefail

if [ "$FEED" == "none" ]; then
  exit 0
fi
branch=$([ "$FEED" == "latest" ] && echo main || echo dev)

# "behind" and "identical": the commit is in the branch. Asked of GitHub, as only one commit is checked out.
status=$(gh api "repos/$GITHUB_REPOSITORY/compare/$branch...$SHA" --jq .status 2>/dev/null) || status=missing
if [ "$status" != "behind" ] && [ "$status" != "identical" ]; then
  echo "::error::$TAG has to be a commit on $branch, and $SHA is not on it ($status)."
  exit 1
fi

if [ "$FEED" == "beta" ]; then
  latest=$(gh release view --repo "$GITHUB_REPOSITORY" --json tagName --jq .tagName 2>/dev/null) || latest=
  latest="${latest#v}"
  base="${VERSION%%-*}"
  highest=$(printf '%s\n%s\n' "$latest" "$base" | sort -V | tail -n1)
  if [ -n "$latest" ] && { [ "$latest" == "$base" ] || [ "$highest" != "$base" ]; }; then
    echo "::error::$TAG is a test version of $base, and $latest is already released. Use the next version."
    exit 1
  fi
fi
