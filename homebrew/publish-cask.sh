#!/usr/bin/env bash
# Puts a version and its checksum in the Homebrew cask, and with --push sends it to the tap.
#
#   ./homebrew/publish-cask.sh           show what the cask would be
#   ./homebrew/publish-cask.sh --push    also send it to the tap
#
#   VERSION             what to publish; package.json's when it is not set
#   ZIP                 the file to get the checksum of; the one in dist-mac/release when it is not set,
#                       or else the one on the release
#   HOMEBREW_TAP_TOKEN  may write to the tap; --push needs it
#
# homebrew/front-matter.rb is where the cask is edited. The ones in the tap are made from it: a
# version like 1.2.3-beta.4 goes to front-matter@beta, and any other to front-matter.
set -euo pipefail
cd "$(dirname "$0")/.."

TAP="estruyf/homebrew-tap"
VERSION="${VERSION:-$(node -p "require('./package.json').version")}"
VERSION="${VERSION#v}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

PUSH=0
case "${1:-}" in
  '') ;;
  --push) PUSH=1 ;;
  *) echo "Unknown option: $1" >&2; exit 1 ;;
esac

name="Front-Matter-$VERSION-arm64.zip"
# What was just built is what is attached to the release, so there is nothing to wait for.
ZIP="${ZIP:-dist-mac/release/$name}"
if [ ! -f "$ZIP" ]; then
  ZIP="$WORK/$name"
  curl -fsSL -o "$ZIP" "https://github.com/estruyf/frontmatter-desktop/releases/download/v$VERSION/$name"
fi
sha="$(shasum -a 256 "$ZIP" | cut -d' ' -f1)"

NAME=front-matter
[[ "$VERSION" == *-beta.* ]] && NAME=front-matter@beta
cask="$WORK/$NAME.rb"
sed -e "s|^  version \".*\"$|  version \"$VERSION\"|" -e "s|^  sha256 \".*\"$|  sha256 \"$sha\"|" homebrew/front-matter.rb > "$cask"
if [ "$NAME" == "front-matter@beta" ]; then
  # The app updates itself to the release after it, so this one only changes with a test version.
  sed -e 's|^cask "front-matter" do$|cask "front-matter@beta" do|' \
    -e 's|front-matter@beta"$|front-matter"|' \
    -e 's|^    url :url$|    skip "Set by the release workflow"|' -e '/^    strategy :github_latest$/d' "$cask" > "$cask.new"
  mv "$cask.new" "$cask"
  if ! grep -q '^cask "front-matter@beta" do$' "$cask" || ! grep -q 'conflicts_with cask: "estruyf/tap/front-matter"$' "$cask" || ! grep -q '^    skip ' "$cask"; then
    echo "The cask for test versions could not be made from homebrew/front-matter.rb." >&2
    exit 1
  fi
fi
# Otherwise a cask that was edited could go out with the version or checksum of before.
if ! grep -q "^  version \"$VERSION\"$" "$cask" || ! grep -q "^  sha256 \"$sha\"$" "$cask"; then
  echo "The version and checksum could not be put in homebrew/front-matter.rb." >&2
  exit 1
fi

if [ "$PUSH" -eq 0 ]; then
  cat "$cask"
  echo "Not sent. Use --push to send it to $TAP." >&2
  exit 0
fi
if [ -z "${HOMEBREW_TAP_TOKEN:-}" ]; then
  echo "--push needs HOMEBREW_TAP_TOKEN, which may write to $TAP." >&2
  exit 1
fi

git clone --quiet --depth 1 "https://x-access-token:${HOMEBREW_TAP_TOKEN}@github.com/$TAP.git" "$WORK/tap"
mkdir -p "$WORK/tap/Casks"
cp "$cask" "$WORK/tap/Casks/$NAME.rb"
git -C "$WORK/tap" add "Casks/$NAME.rb"
if git -C "$WORK/tap" diff --cached --quiet; then
  echo "$TAP already has $VERSION."
  exit 0
fi
git -C "$WORK/tap" -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit --quiet -m "$NAME $VERSION"
git -C "$WORK/tap" push --quiet
echo "Sent $VERSION to $TAP."
