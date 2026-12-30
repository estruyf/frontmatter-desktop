#!/usr/bin/env bash
# The version of a release and the updates it belongs to. Reads TAG and PRERELEASE, and adds
# VERSION and FEED to $GITHUB_ENV. The same rules as Seshboard.
#
# FEED: `latest` for a release, `beta` for a pre-release with a tag like v1.2.3-beta.4, and `none`
# for any other pre-release: it gets the files, but no app is updated to it.
# DRY_RUN=true, for a run by hand: a version no release has, such as 1.2.3-dryrun.42.
set -euo pipefail

if [ "${DRY_RUN:-false}" == "true" ]; then
  version="$(node -p "require('./package.json').version")-dryrun.${GITHUB_RUN_NUMBER:-0}"
  feed=none
  echo "::notice::Trying it as $version. Nothing is published."
else
  version="${TAG#v}"
  if ! [[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "::error::The tag '$TAG' is not a version like v1.2.3."
    exit 1
  fi
  if [[ "$version" =~ -beta\.[0-9]+$ ]]; then
    if [ "$PRERELEASE" != "true" ]; then
      echo "::error::$TAG is a test version. Publish it as a pre-release."
      exit 1
    fi
    feed=beta
  elif [ "$PRERELEASE" == "true" ]; then
    echo "::notice::$TAG is a pre-release, but not like v1.2.3-beta.4: no app is updated to it."
    feed=none
  elif [[ "$version" == *-* ]]; then
    echo "::error::$TAG is not a finished version, and would go to everyone. Publish it as a pre-release."
    exit 1
  else
    feed=latest
    # What is in the repository has to say the same: README, `npm run package` and dry runs use it.
    if [ "$version" != "$(node -p "require('./package.json').version")" ]; then
      echo "::error::The tag is $TAG, and package.json has another version."
      exit 1
    fi
  fi
fi

echo "VERSION=$version" >> "$GITHUB_ENV"
echo "FEED=$feed" >> "$GITHUB_ENV"
