#!/bin/zsh
# Builds the mac app from a tarball of the source and installs it in /Applications.
#
#   scripts/install-mac.sh                from a checkout: builds its committed HEAD
#   scripts/install-mac.sh --ref v0.1.0   a tag, branch or commit instead
#   curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install-mac.sh | zsh
#                                         no checkout: downloads the latest release's source
#                                         (main while there is none)
#
# Options (they combine; after `| zsh -s --` when piped):
#   --ref REF     what to build (default: HEAD in a checkout, else the latest release)
#   --remote      download from GitHub even when run from a checkout
#   --universal   one app for Apple silicon and Intel (the default on an Intel mac)
#   --dest DIR    install somewhere else (default /Applications; ~/Applications needs no admin)
#   --yes         replace an installed app without asking (quitting it if it runs)
#   --open        open the app once it is installed
#
# The source is packed into a tarball (git archive, or GitHub's) and built in a
# temporary folder, so a checkout's uncommitted changes, node_modules and dist
# never get in. Apple silicon gets an Apple silicon build; an Intel mac gets a
# universal one, which also runs if the app is later moved to Apple silicon.
# Needs Xcode's command line tools, Go and Node. The app is signed ad hoc,
# which is enough to run it on the mac that built it.
set -euo pipefail

REPO=pkhsaxena/berglas-ui
APP_NAME=berglas-ui.app

REF= REMOTE= UNIVERSAL= DEST=/Applications YES= OPEN=
while (( $# )); do
  case $1 in
    --ref) REF=${2:?--ref needs a value}; shift ;;
    --remote) REMOTE=1 ;;
    --universal) UNIVERSAL=1 ;;
    --dest) DEST=${2:?--dest needs a value}; shift ;;
    --yes | -y) YES=1 ;;
    --open) OPEN=1 ;;
    -h | --help) sed -n '2,25p' "${0:A}" 2>/dev/null || echo "see https://github.com/$REPO/blob/main/scripts/install-mac.sh"; exit 0 ;;
    *) echo "error: unknown option $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

fail() { echo "error: $*" >&2; exit 1; }
step() { print -P "%B==> $*%b"; }

# answers come from the terminal, also when the script itself arrives on stdin (curl | zsh)
ask() { # ask <question>: true on y/yes
  local reply
  # /dev/tty exists even without a terminal; only opening it tells
  { : </dev/tty } 2>/dev/null || fail "can't ask without a terminal: $1 (rerun with --yes)"
  print -n "$1 [y/N] " >/dev/tty
  read -r reply </dev/tty
  [[ $reply == [yY] || $reply == [yY][eE][sS] ]]
}

# ---- checks -------------------------------------------------------------------

[[ $(uname -s) == Darwin ]] || fail "the mac app builds on macOS only; elsewhere use the browser version or Docker (see the README)"
xcode-select -p >/dev/null 2>&1 || fail "Xcode's command line tools are missing: run  xcode-select --install"
command -v go >/dev/null || fail "Go is missing: https://go.dev/dl/ (or brew install go)"
command -v npm >/dev/null || fail "Node is missing: https://nodejs.org/ (or brew install node)"
command -v curl >/dev/null || fail "curl is missing"

# Apple silicon, also when this shell runs under Rosetta (uname -m then says x86_64)
if [[ $(sysctl -in hw.optional.arm64 2>/dev/null) == 1 ]]; then
  [[ -n $UNIVERSAL ]] && BUILD="universal (Apple silicon and Intel)" || BUILD="Apple silicon"
else
  UNIVERSAL=1 BUILD="universal (Intel and Apple silicon)"
fi

# the checkout this script sits in, if any (none when piped: $0 is then "zsh")
CHECKOUT=
if [[ -z $REMOTE && -f ${0:A} ]]; then
  root=${0:A:h:h}
  [[ -f $root/scripts/build-mac.sh && -f $root/core/go.mod ]] && git -C "$root" rev-parse --git-dir >/dev/null 2>&1 && CHECKOUT=$root
fi

WORK=$(mktemp -d -t berglas-ui-install)
trap 'rm -rf "$WORK"' EXIT

# ---- source tarball -----------------------------------------------------------

if [[ -n $CHECKOUT ]]; then
  REF=${REF:-HEAD}
  git -C "$CHECKOUT" rev-parse --verify -q "$REF^{commit}" >/dev/null || fail "$REF is not a commit in $CHECKOUT"
  if [[ $REF == HEAD && -n $(git -C "$CHECKOUT" status --porcelain --untracked-files=no) ]]; then
    echo "note: building the last commit; uncommitted changes are not included"
  fi
  VERSION=$(git -C "$CHECKOUT" describe --tags --always "$REF")
  step "Packing $REF ($VERSION) from $CHECKOUT"
  git -C "$CHECKOUT" archive --format=tar.gz --prefix=berglas-ui/ -o "$WORK/src.tar.gz" "$REF"
else
  if [[ -z $REF ]]; then
    # the latest release, or main before the first one
    REF=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null |
      sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1) || true
    REF=${REF:-main}
  fi
  VERSION=$REF
  step "Downloading $REPO at $REF"
  curl -fSL --progress-bar -o "$WORK/src.tar.gz" "https://github.com/$REPO/archive/$REF.tar.gz" ||
    fail "couldn't download $REF from github.com/$REPO"
fi

mkdir "$WORK/src"
tar -xzf "$WORK/src.tar.gz" -C "$WORK/src" --strip-components 1
[[ -x $WORK/src/scripts/build-mac.sh ]] || fail "$REF has no scripts/build-mac.sh; it predates the mac app"

# ---- build --------------------------------------------------------------------

# from inside the unpacked source: npm --prefix pointing outside the current
# folder checks the wrong project and refuses the lock file
cd "$WORK/src"
step "Installing the ui's packages"
(cd ui && npm ci --no-audit --no-fund --loglevel=error)

step "Building the mac app: $BUILD"
UNIVERSAL=$UNIVERSAL VERSION=$VERSION scripts/build-mac.sh
BUILT=$WORK/src/dist/$APP_NAME
[[ -d $BUILT ]] || fail "the build finished without $BUILT"

# ---- install ------------------------------------------------------------------

TARGET=$DEST/$APP_NAME
mkdir -p "$DEST" 2>/dev/null || true
[[ -w $DEST ]] || fail "can't write to $DEST (an admin account can); or install with  --dest ~/Applications"

if pgrep -qf "$TARGET/Contents/MacOS/berglas-ui"; then
  [[ -n $YES ]] || ask "berglas-ui is running from $TARGET. Quit it to install the new one?" || fail "left the running app alone; nothing installed"
  echo "quitting the running berglas-ui"
  osascript -e 'tell application id "dev.berglas-ui.desktop" to quit' >/dev/null 2>&1 ||
    osascript -e "tell application \"$TARGET\" to quit" >/dev/null 2>&1 || true
  for _ in {1..20}; do pgrep -qf "$TARGET/Contents/MacOS/berglas-ui" || break; sleep 0.5; done
  pgrep -qf "$TARGET/Contents/MacOS/berglas-ui" && fail "berglas-ui is still running; quit it and run this again"
fi

if [[ -e $TARGET ]]; then
  old=$(defaults read "$TARGET/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo "unknown version")
  [[ -n $YES ]] || ask "Replace the installed berglas-ui ($old) in $DEST with $VERSION?" || fail "kept the installed app; nothing changed"
fi

step "Installing in $DEST"
# copy next to it first, then swap, so a failed copy never leaves half an app
NEW=$DEST/.berglas-ui-installing.app
rm -rf "$NEW"
ditto "$BUILT" "$NEW"
if [[ -e $TARGET ]]; then
  mv "$TARGET" "$WORK/previous.app"
  mv "$NEW" "$TARGET" || { mv "$WORK/previous.app" "$TARGET"; fail "couldn't put the new app in place; the old one is back"; }
else
  mv "$NEW" "$TARGET"
fi

echo "installed $TARGET ($VERSION, $BUILD)"
if [[ -n $OPEN ]]; then open "$TARGET"; else echo "open it with:  open \"$TARGET\""; fi
