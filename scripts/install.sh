#!/bin/sh
# Installs berglas-ui: the mac app, the command line version, or its Docker image.
#
#   curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh | sh
#
# In a terminal it asks what to install and shows a summary before it changes
# anything. Options answer the questions ahead of time (after `| sh -s --` when
# piped); --help lists them. Without a terminal, or with --yes, it asks nothing
# and uses the defaults.
#
# Every download is checked against the release's SHA-256 checksums. Nothing runs
# with sudo. Plain POSIX sh, so it runs under dash, bash, zsh and busybox.
#
# The whole script is functions until the last line, so a download cut off
# halfway runs nothing.

# shellcheck disable=SC2088,SC2154,SC1003,SC2015
# SC2088: the ~ in strings is for showing; SC2154: choose and ask assign through eval;
# SC1003: a backslash spinner frame; SC2015: A && B || C cleans up after A or B fails

REPO=pkhsaxena/berglas-ui
IMAGE=ghcr.io/pkhsaxena/berglas-ui
APP=berglas-ui.app

usage() {
  cat <<EOF
Installs berglas-ui. In a terminal it asks what to install; these options answer ahead.

  curl -fsSL https://raw.githubusercontent.com/$REPO/main/scripts/install.sh | sh -s -- [options]

What to install:
  --app           the mac app, from the release's .dmg (the default on macOS)
  --from-source   the mac app, built on this mac from source (Xcode tools, Go and Node)
  --binary        the command line version, which opens in your browser (the default on Linux)
  --docker        the command line version in Docker, kept running in the background

Options:
  --version V     a release (v0.1.1) instead of the latest; --from-source also takes a branch or commit
  --dest DIR      where the app or the binary goes (/Applications, ~/.local/bin)
  --universal     --from-source: build for Apple silicon and Intel
  --port N        --docker: the port on this machine (8080)
  --demo          --docker: made-up secrets, no Google account; nothing is saved
  --open          open the app once it's installed
  -y, --yes       ask nothing: use the defaults, and replace or quit what's installed
  -h, --help      this help

Environment:
  GOOGLE_APPLICATION_CREDENTIALS  --docker: the Google credentials file to use; when it's not set,
                                  a terminal asks, and gcloud's login is the default
EOF
}

# ---- output -------------------------------------------------------------------

ui_setup() {
  B='' D='' G='' Y='' RED='' C='' R='' HIDE='' SHOW='' SPIN=''
  if [ -t 1 ] && [ "${TERM:-dumb}" != dumb ]; then
    SPIN=1
    HIDE=$(printf '\033[?25l') SHOW=$(printf '\033[?25h')
    if [ -z "${NO_COLOR:-}" ]; then
      B=$(printf '\033[1m') D=$(printf '\033[2m') G=$(printf '\033[32m') Y=$(printf '\033[33m')
      RED=$(printf '\033[31m') C=$(printf '\033[36m') R=$(printf '\033[0m')
    fi
  fi
  case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} in
    *[Uu][Tt][Ff]-8* | *[Uu][Tt][Ff]8*) UTF=1 OK='✓' BAD='✗' WARN='!' DOT='·' LINE='─' BAR='│' ELL='…' ;;
    *) UTF='' OK='ok' BAD='x' WARN='!' DOT='-' LINE='-' BAR='|' ELL='...' ;;
  esac
}

say() { printf '%s\n' "$*"; }
ok() { printf '  %s%s%s %s\n' "$G" "$OK" "$R" "$*"; }
warn() { printf '  %s%s %s%s\n' "$Y$B" "$WARN" "$*" "$R"; }
note() { printf '    %s%s%s\n' "$D" "$*" "$R"; }
die() {
  printf '%s\n  %s%s %s%s\n' "$SHOW" "$RED$B" "$BAD" "$*" "$R" >&2
  exit 1
}

rule() { # a line, $1 characters wide, with an optional title
  rl_s="$LINE$LINE $2 " rl_n=$((${#2} + 4))
  [ -z "$2" ] && rl_s='' rl_n=0
  while [ "$rl_n" -lt "$1" ]; do rl_s="$rl_s$LINE" rl_n=$((rl_n + 1)); done
  printf '  %s%s%s\n' "$D" "$rl_s" "$R"
}

frame() {
  if [ -n "$UTF" ]; then
    case $(($1 % 10)) in
      0) printf '⠋' ;; 1) printf '⠙' ;; 2) printf '⠹' ;; 3) printf '⠸' ;; 4) printf '⠼' ;;
      5) printf '⠴' ;; 6) printf '⠦' ;; 7) printf '⠧' ;; 8) printf '⠇' ;; *) printf '⠏' ;;
    esac
  else
    case $(($1 % 4)) in 0) printf '|' ;; 1) printf '/' ;; 2) printf '-' ;; *) printf '\\' ;; esac
  fi
}

clock() { printf '%d:%02d' $(($1 / 60)) $(($1 % 60)); }

spin() { # spin DOING T0: the spinner, until killed
  sp_i=0
  while :; do
    printf '\r  %s%s%s %s%s %s%s%s ' "$C" "$(frame $sp_i)" "$R" "$1" "$ELL" \
      "$D" "$(clock $(($(date +%s) - $2)))" "$R"
    sp_i=$((sp_i + 1))
    sleep 0.1
  done
}

# run DOING DONE COMMAND...: runs the command with its output in the log, with a
# spinner meanwhile; on failure prints the end of the log and stops. The command
# runs in the foreground, so Ctrl-C reaches it and what it sets stays set.
run() {
  run_doing=$1 run_done=$2
  shift 2
  printf '\n### %s\n' "$run_doing" >>"$LOG"
  run_t0=$(date +%s)
  if [ -n "$SPIN" ]; then
    printf '%s' "$HIDE"
    spin "$run_doing" "$run_t0" &
    RUN_PID=$!
  else
    printf '  %s%s\n' "$run_doing" "$ELL"
  fi
  if "$@" >>"$LOG" 2>&1 </dev/null; then run_rc=0; else run_rc=$?; fi
  if [ -n "$RUN_PID" ]; then
    kill "$RUN_PID" 2>/dev/null
    wait "$RUN_PID" 2>/dev/null
    RUN_PID=''
    printf '\r\033[K%s' "$SHOW"
  fi
  run_s=$(($(date +%s) - run_t0))
  if [ "$run_rc" -eq 0 ]; then
    if [ "$run_s" -ge 3 ]; then ok "$run_done  $D$(clock "$run_s")$R"; else ok "$run_done"; fi
    return 0
  fi
  KEEP_LOG=1
  printf '  %s%s %s failed%s (exit %s)\n\n' "$RED$B" "$BAD" "$run_doing" "$R" "$run_rc" >&2
  printf '    %sthe end of the log:%s\n' "$D" "$R" >&2
  tail -n 30 "$LOG" | sed "s/^/    $BAR /" >&2
  printf '\n    full log: %s\n' "$LOG" >&2
  exit 1
}

# ---- questions ----------------------------------------------------------------

# whether questions can be asked: answers come from the terminal, also when the
# script itself arrives on stdin (curl | sh)
can_ask() {
  [ -z "$YES" ] && [ -t 1 ] && { : </dev/tty; } 2>/dev/null
}

answer() { # read a line from the terminal into ANSWER
  if ! IFS= read -r ANSWER </dev/tty; then
    printf '\n'
    die "no answer; nothing was changed"
  fi
}

# key: reads one key from the terminal into KEY, without waiting for Enter
# (Enter gives ''). As Homebrew's installer does, keys don't send signals
# meanwhile: Ctrl-C and Ctrl-D arrive as keys, so the terminal is always set
# back before anything else happens.
key() {
  ky_saved=$(stty -g </dev/tty)
  stty -icanon -isig -echo min 1 time 0 </dev/tty
  KEY=$(dd bs=1 count=1 2>/dev/null </dev/tty)
  case $KEY in "$(printf '\033')") # an arrow or other key that sends several bytes: drop the rest
    stty min 0 time 1 </dev/tty
    dd bs=16 count=1 >/dev/null 2>&1 </dev/tty ;;
  esac
  stty "$ky_saved" </dev/tty
}

choose() { # choose VAR DEFAULT QUESTION "label|detail"...: a numbered menu, one key picks
  ch_var=$1 ch_def=$2
  printf '\n  %s%s%s\n' "$B" "$3" "$R"
  shift 3
  ch_n=0
  for ch_o in "$@"; do
    ch_n=$((ch_n + 1))
    printf '    %s%d)%s %-14s %s%s%s\n' "$C" "$ch_n" "$R" "${ch_o%%|*}" "$D" "${ch_o#*|}" "$R"
  done
  while :; do
    printf '  Your selection? %s[%s]%s ' "$D" "$ch_def" "$R"
    key
    ch_a=${KEY:-$ch_def}
    case $ch_a in
      [1-9]) if [ "$ch_a" -le "$ch_n" ]; then printf '%s\n' "$ch_a"; break; fi ;;
      "$(printf '\003')" | "$(printf '\004')") printf '\n'; die "stopped; nothing was changed" ;;
    esac
    printf '\n  %sInvalid selection.%s\n' "$Y" "$R"
  done
  eval "$ch_var=\$ch_a"
}

# answer_path PROMPT: reads a path into ANSWER, the script doing the editing so
# Tab can complete it the way shells do: one match is filled in (a folder with
# its /), several fill in what they all start with, and a Tab that can't fill in
# more lists them. Backspace, Ctrl-U (clear) and Ctrl-W (back a folder) edit;
# arrows do nothing. PROMPT is what was printed, to show again under a list.
# Keys don't send signals meanwhile (see key), so Ctrl-C and Ctrl-D quit here.
answer_path() {
  ap_tab=$(printf '\t') ap_esc=$(printf '\033')
  ap_saved=$(stty -g </dev/tty)
  stty -icanon -isig -echo min 1 time 0 </dev/tty
  ANSWER=''
  while :; do
    ap_k=$(dd bs=1 count=1 2>/dev/null </dev/tty)
    case $ap_k in
      '') break ;; # Enter
      "$ap_tab") complete_path "$1" ;;
      "$(printf '\177')" | "$(printf '\010')") [ -n "$ANSWER" ] && erase_to "${ANSWER%?}" ;;
      "$(printf '\025')") erase_to '' ;;
      "$(printf '\027')") # Ctrl-W: back to the folder before the last one
        ap_t=${ANSWER%/}
        case $ap_t in */*) erase_to "${ap_t%/*}/" ;; *) erase_to '' ;; esac ;;
      "$(printf '\003')" | "$(printf '\004')")
        stty "$ap_saved" </dev/tty
        printf '\n'
        die "stopped; nothing was changed" ;;
      "$ap_esc") # an arrow or other key that sends several bytes: drop the rest
        stty min 0 time 1 </dev/tty
        dd bs=16 count=1 >/dev/null 2>&1 </dev/tty
        stty min 1 time 0 </dev/tty ;;
      [[:cntrl:]]) ;;
      *) ANSWER=$ANSWER$ap_k; printf '%s' "$ap_k" ;;
    esac
  done
  stty "$ap_saved" </dev/tty
  printf '\n'
}

erase_to() { # erase_to TEXT: shortens ANSWER to TEXT, a start of it, on screen too
  et_n=$((${#ANSWER} - ${#1}))
  while [ "$et_n" -gt 0 ]; do printf '\b \b'; et_n=$((et_n - 1)); done
  ANSWER=$1
}

complete_path() { # complete_path PROMPT: Tab in answer_path
  if [ "$ANSWER" = '~' ]; then ANSWER='~/'; printf '/'; return; fi
  cp_dir='' cp_base=$ANSWER
  case $ANSWER in */*) cp_dir=${ANSWER%/*}/ cp_base=${ANSWER##*/} ;; esac
  cp_pfx=$(expand_home "$cp_dir")
  # what the matches start with, how many there are, and the longest name
  cp_n=0 cp_lcp='' cp_w=0
  for cp_f in "$cp_pfx$cp_base"*; do
    [ -e "$cp_f" ] || [ -L "$cp_f" ] || continue
    cp_name=${cp_f#"$cp_pfx"}
    [ -d "$cp_f" ] && cp_name=$cp_name/
    cp_n=$((cp_n + 1))
    [ ${#cp_name} -gt "$cp_w" ] && cp_w=${#cp_name}
    if [ "$cp_n" -eq 1 ]; then
      cp_lcp=$cp_name
    else
      while [ -n "$cp_lcp" ]; do
        case $cp_name in "$cp_lcp"*) break ;; esac
        cp_lcp=${cp_lcp%?}
      done
    fi
  done
  if [ "$cp_n" -eq 0 ]; then printf '\a'; return; fi
  if [ ${#cp_lcp} -gt ${#cp_base} ]; then
    cp_more=${cp_lcp#"$cp_base"}
    ANSWER=$ANSWER$cp_more
    printf '%s' "$cp_more"
    return
  fi
  # several, and nothing more to fill in: list them in columns, as shells do
  cp_cols=$(stty size </dev/tty 2>/dev/null | cut -d' ' -f2)
  case $cp_cols in '' | *[!0-9]* | 0) cp_cols=80 ;; esac
  cp_per=$(((cp_cols - 2) / (cp_w + 2)))
  [ "$cp_per" -ge 1 ] || cp_per=1
  cp_lines=$(((cp_n + cp_per - 1) / cp_per))
  if [ "$cp_n" -gt 100 ]; then
    printf '\n  Show all %d matches (%d lines)? (y/n) ' "$cp_n" "$cp_lines"
    cp_k=$(dd bs=1 count=1 2>/dev/null </dev/tty)
    case $cp_k in
      [yY]) ;;
      *) printf '\n%s%s' "$1" "$ANSWER"; return ;;
    esac
  fi
  printf '\n'
  cp_i=0
  for cp_f in "$cp_pfx$cp_base"*; do
    [ -e "$cp_f" ] || [ -L "$cp_f" ] || continue
    cp_name=${cp_f#"$cp_pfx"}
    [ -d "$cp_f" ] && cp_name=$cp_name/
    cp_i=$((cp_i + 1))
    [ $((cp_i % cp_per)) -eq 1 ] || [ "$cp_per" -eq 1 ] && printf '  '
    if [ $((cp_i % cp_per)) -eq 0 ] || [ "$cp_i" -eq "$cp_n" ]; then
      printf '%s\n' "$cp_name"
    else
      printf "%-$((cp_w + 2))s" "$cp_name"
    fi
  done
  printf '%s%s' "$1" "$ANSWER"
}

# ask VAR DEFAULT QUESTION [CHECK] [path]: a line of text, checked by the function
# CHECK; with "path", Tab completes it (answer_path)
ask() {
  as_var=$1 as_def=$2 as_q=$3 as_check=${4:-} as_path=${5:-}
  while :; do
    if [ -n "$as_def" ]; then as_p=$(printf '  %s %s[%s]%s ' "$as_q" "$D" "$as_def" "$R"); else as_p="  $as_q "; fi
    printf '%s' "$as_p"
    if [ -n "$as_path" ]; then answer_path "$as_p"; else answer; fi
    as_a=${ANSWER:-$as_def}
    if [ -n "$as_a" ] && { [ -z "$as_check" ] || $as_check "$as_a"; }; then break; fi
  done
  eval "$as_var=\$as_a"
}

confirm() { # confirm QUESTION: true on yes. There's no default: Enter alone asks again
  while :; do
    printf '  %s (y/n) ' "$1"
    answer
    case $ANSWER in
      [yY] | [yY][eE][sS]) return 0 ;;
      [nN] | [nN][oO]) return 1 ;;
    esac
    printf '  %sType y or n.%s\n' "$Y" "$R"
  done
}

check_port() {
  case $1 in '' | *[!0-9]*) ;; *) [ "$1" -ge 1 ] && [ "$1" -le 65535 ] && return 0 ;; esac
  printf '  %sA port is a number from 1 to 65535.%s\n' "$Y" "$R"
  return 1
}

check_ref() {
  case $1 in
    *[!A-Za-z0-9._/-]* | -*) printf '  %sThat is not a tag, branch or commit.%s\n' "$Y" "$R"; return 1 ;;
  esac
}

expand_home() { # ~ and ~/x to $HOME
  case $1 in
    '~') printf '%s' "$HOME" ;;
    '~/'*) printf '%s/%s' "$HOME" "${1#\~/}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# $HOME/x as ~/x, for showing
tilde() { case $1 in "$HOME"/*) printf '~/%s' "${1#"$HOME"/}" ;; *) printf '%s' "$1" ;; esac; }

# ---- downloads ----------------------------------------------------------------

fetch() { # fetch URL FILE
  curl -fsSL --retry 2 --connect-timeout 20 -o "$2" "$1"
}

exists() { # whether URL answers (a release asset)
  curl -fsSIL --retry 2 --connect-timeout 20 -o /dev/null "$1" 2>/dev/null
}

asset() { printf 'https://github.com/%s/releases/download/%s/%s' "$REPO" "$1" "$2"; }

latest_release() { # the latest release's tag, from the redirect of /releases/latest
  curl -fsSI --connect-timeout 20 "https://github.com/$REPO/releases/latest" 2>/dev/null |
    tr -d '\r' | sed -n 's|^[Ll]ocation: .*/releases/tag/\(.*\)$|\1|p' | head -n 1
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  else
    shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

verify() { # verify FILE CHECKSUMS NAME: FILE's checksum is NAME's line in CHECKSUMS
  vf_want=$(awk -v n="$3" '$2 == n || $2 == "*" n { print $1; exit }' "$2")
  if [ -z "$vf_want" ]; then
    echo "$3 is not in the release's checksums"
    return 1
  fi
  vf_got=$(sha256 "$1")
  if [ "$vf_got" != "$vf_want" ]; then
    echo "checksum mismatch for $3: expected $vf_want, got $vf_got"
    return 1
  fi
  echo "$3: sha256 $vf_got"
}

# ---- the platform -------------------------------------------------------------

detect() {
  case $(uname -s) in
    Darwin) OS=darwin OS_NAME=macOS ;;
    Linux) OS=linux OS_NAME=Linux ;;
    *) die "this installer runs on macOS and Linux; elsewhere see https://github.com/$REPO#getting-started" ;;
  esac
  if [ "$OS" = darwin ]; then
    # Apple silicon, also when this shell runs under Rosetta (uname -m then says x86_64)
    if [ "$(sysctl -in hw.optional.arm64 2>/dev/null)" = 1 ]; then ARCH=arm64; else ARCH=amd64; fi
  else
    case $(uname -m) in
      x86_64 | amd64) ARCH=amd64 ;;
      aarch64 | arm64) ARCH=arm64 ;;
      *) die "no build for $(uname -m); the releases have amd64 and arm64" ;;
    esac
  fi
  if [ "$ARCH" = arm64 ] && [ "$OS" = darwin ]; then ARCH_NAME='Apple silicon'; else ARCH_NAME=$ARCH; fi
}

need() { # need COMMAND HINT...: collects what is missing in MISSING
  command -v "$1" >/dev/null 2>&1 || MISSING="$MISSING
    $1: $2"
}

check_needs() {
  if [ -n "$MISSING" ]; then
    die "missing what this needs:$MISSING"
  fi
}

# the checkout this script sits in, when it runs from one (none when piped)
find_checkout() {
  CHECKOUT=''
  case $0 in */install.sh) ;; *) return 0 ;; esac
  [ -f "$0" ] || return 0
  fc_root=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd) || return 0
  if [ -f "$fc_root/scripts/build-mac.sh" ] && [ -f "$fc_root/core/go.mod" ] &&
    git -C "$fc_root" rev-parse --git-dir >/dev/null 2>&1; then
    CHECKOUT=$fc_root
  fi
}

# ---- choosing -----------------------------------------------------------------

pick_mode() {
  if [ -n "$MODE" ]; then
    if [ "$OS" != darwin ] && { [ "$MODE" = app ] || [ "$MODE" = source ]; }; then
      die "the mac app is for macOS; on $OS_NAME use --binary or --docker"
    fi
    return 0
  fi
  if [ "$OS" = darwin ]; then
    MODE=app
    if [ -n "$ASK" ]; then
      choose pm_n 1 'What would you like to install?' \
        'Mac app|from the release .dmg (recommended)' \
        'Mac app, built|from source on this mac; needs Xcode tools, Go, Node' \
        'Command line|the berglas-ui binary; opens in your browser' \
        'Docker|the browser version in a container, kept running'
      case $pm_n in 1) MODE=app ;; 2) MODE=source ;; 3) MODE=binary ;; 4) MODE=docker ;; esac
    fi
  else
    MODE=binary
    if [ -n "$ASK" ]; then
      choose pm_n 1 'What would you like to install?' \
        'Command line|the berglas-ui binary; opens in your browser (recommended)' \
        'Docker|the browser version in a container, kept running'
      case $pm_n in 1) MODE=binary ;; 2) MODE=docker ;; esac
    fi
  fi
}

# VERSION is a release tag for app, binary and docker; with --from-source any ref
pick_version() {
  LATEST=$(latest_release)
  if [ -n "$VERSION" ]; then
    if [ "$MODE" != source ]; then
      case $VERSION in [0-9]*) VERSION=v$VERSION ;; esac
    fi
    return 0
  fi
  if [ "$MODE" = source ]; then
    pv_opts=''
    set --
    if [ -n "$CHECKOUT" ]; then
      set -- "$@" "this checkout|its last commit, $(git -C "$CHECKOUT" describe --tags --always HEAD 2>/dev/null)"
      pv_opts="$pv_opts HEAD"
    fi
    if [ -n "$LATEST" ]; then
      set -- "$@" "$LATEST|the latest release"
      pv_opts="$pv_opts $LATEST"
    fi
    set -- "$@" "main|the newest code, not released yet" "other|a tag, branch or commit"
    pv_opts="$pv_opts main other"
    if [ -z "$ASK" ]; then
      # shellcheck disable=SC2086 # split on purpose: refs have no spaces
      set -- $pv_opts
      VERSION=$1
      return 0
    fi
    choose pv_n 1 'Which version?' "$@"
    # shellcheck disable=SC2086
    set -- $pv_opts
    eval "VERSION=\${$pv_n}"
    if [ "$VERSION" = other ]; then ask VERSION '' 'Tag, branch or commit:' check_ref; fi
    return 0
  fi
  [ -n "$LATEST" ] || die "couldn't find the latest release on github.com/$REPO (offline?); pass --version"
  VERSION=$LATEST
  if [ -n "$ASK" ]; then
    choose pv_n 1 'Which version?' "$LATEST|the latest release" 'other|an earlier release'
    if [ "$pv_n" = 2 ]; then
      ask VERSION '' 'Release (for example v0.1.0):' check_ref
      case $VERSION in [0-9]*) VERSION=v$VERSION ;; esac
    fi
  fi
}

pick_app_dest() {
  if [ -n "$DEST" ]; then DEST=$(expand_home "$DEST"); return 0; fi
  if [ -w /Applications ]; then pd_def=1 pd_sys=''; else pd_def=2 pd_sys='; you need an admin account'; fi
  DEST=/Applications
  [ "$pd_def" = 2 ] && DEST=$HOME/Applications
  if [ -n "$ASK" ]; then
    choose pd_n "$pd_def" 'Install it in' "/Applications|for everyone on this mac$pd_sys" \
      '~/Applications|for you only' 'other|a folder you choose'
    case $pd_n in
      1) DEST=/Applications ;;
      2) DEST=$HOME/Applications ;;
      3) ask DEST '' 'Folder:' '' path; DEST=$(expand_home "$DEST") ;;
    esac
  fi
}

pick_open() {
  if [ -z "$OPEN" ] && [ -n "$ASK" ]; then
    if confirm "Open berglas-ui when it's installed?"; then OPEN=1; fi
  fi
}

pick_bin_dest() {
  if [ -n "$DEST" ]; then DEST=$(expand_home "$DEST"); return 0; fi
  DEST=$HOME/.local/bin
  if [ -n "$ASK" ]; then
    if [ -w /usr/local/bin ]; then pb_sys='for everyone'; else pb_sys='needs an admin account'; fi
    choose pb_n 1 'Install it in' '~/.local/bin|for you only' "/usr/local/bin|$pb_sys" 'other|a folder you choose'
    case $pb_n in
      2) DEST=/usr/local/bin ;;
      3) ask DEST '' 'Folder:' '' path; DEST=$(expand_home "$DEST") ;;
    esac
  fi
}

# ---- the mac app --------------------------------------------------------------

app_running() { pgrep -f "$TARGET/Contents/MacOS/berglas-ui" >/dev/null 2>&1; }

app_version() { defaults read "$1/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo 'unknown version'; }

prepare_app() {
  need curl 'https://curl.se'
  need hdiutil 'part of macOS'
  check_needs
  pick_version
  pick_app_dest
  pick_open
  DMG="berglas-ui-${VERSION#v}-universal.dmg"
  exists "$(asset "$VERSION" "$DMG")" || die "$VERSION has no mac app ($DMG); see https://github.com/$REPO/releases"
  # releases from v0.1.2 on publish the .dmg's checksum next to it
  if exists "$(asset "$VERSION" "$DMG.sha256")"; then DMG_SUM=1; else DMG_SUM=''; fi
  TARGET=$DEST/$APP
}

do_app() {
  run "Downloading $DMG" "Downloaded $DMG" fetch "$(asset "$VERSION" "$DMG")" "$WORK/$DMG"
  if [ -n "$DMG_SUM" ]; then
    run 'Checking its checksum' 'Checksum matches' download_and_verify "$DMG.sha256" "$WORK/$DMG" "$DMG"
  fi
  run 'Unpacking the app' 'Unpacked the app' unpack_dmg
  install_app "$WORK/app/$APP"
}

download_and_verify() { # download_and_verify SUMS_ASSET FILE NAME
  fetch "$(asset "$VERSION" "$1")" "$WORK/$1" && verify "$2" "$WORK/$1" "$3"
}

unpack_dmg() {
  mkdir -p "$WORK/mnt" "$WORK/app" || return 1
  hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$WORK/mnt" "$WORK/$DMG" || return 1
  MOUNTED=$WORK/mnt
  if [ ! -d "$WORK/mnt/$APP" ]; then
    echo "the .dmg has no $APP"
    hdiutil detach -quiet "$WORK/mnt"
    return 1
  fi
  ditto "$WORK/mnt/$APP" "$WORK/app/$APP" || { hdiutil detach -quiet "$WORK/mnt"; return 1; }
  hdiutil detach -quiet "$WORK/mnt"
}

quit_app() {
  # by its path: by its bundle id it could be another copy of the app. It may
  # answer "User cancelled" (-128) and quit anyway; what counts is that it's gone
  osascript -e "tell application \"$TARGET\" to quit"
  qa_i=0
  while app_running && [ "$qa_i" -lt 30 ]; do sleep 0.5; qa_i=$((qa_i + 1)); done
  if app_running; then
    echo "berglas-ui is still running after 15 seconds"
    return 1
  fi
}

# copies next to the installed app first, then swaps, so a failed copy never leaves half an app
swap_app() { # swap_app BUILT
  rm -rf "$NEW" && ditto "$1" "$NEW" || return 1
  if [ -e "$TARGET" ]; then
    mv "$TARGET" "$WORK/previous.app" || return 1
    if ! mv "$NEW" "$TARGET"; then
      mv "$WORK/previous.app" "$TARGET"
      echo "couldn't put the new app in place; the previous one is back"
      return 1
    fi
  else
    mv "$NEW" "$TARGET" || return 1
  fi
  NEW=''
}

install_app() { # install_app BUILT
  if app_running; then run 'Quitting the running berglas-ui' 'Quit the running berglas-ui' quit_app; fi
  NEW=$DEST/.berglas-ui-installing.app
  run "Installing in $(tilde "$DEST")" "Installed $(tilde "$TARGET")" swap_app "$1"
}

# ---- built from source --------------------------------------------------------

prepare_source() {
  xcode-select -p >/dev/null 2>&1 || MISSING="$MISSING
    Xcode's command line tools: run  xcode-select --install"
  need go 'https://go.dev/dl/ (or brew install go)'
  need npm 'https://nodejs.org/ (or brew install node)'
  need curl 'https://curl.se'
  check_needs
  find_checkout
  pick_version
  if [ "$ARCH" = arm64 ]; then
    if [ -z "$UNIVERSAL" ] && [ -n "$ASK" ]; then
      choose ps_n 1 'Build for' 'this mac|Apple silicon' 'universal|Apple silicon and Intel, slower to build'
      [ "$ps_n" = 2 ] && UNIVERSAL=1
    fi
  else
    # an Intel mac gets a universal app, which also runs if it is moved to Apple silicon later
    UNIVERSAL=1
  fi
  if [ -n "$UNIVERSAL" ]; then BUILD='universal (Apple silicon and Intel)'; else BUILD='Apple silicon'; fi
  pick_app_dest
  pick_open
  TARGET=$DEST/$APP
  SRC_LOCAL=''
  if [ -n "$CHECKOUT" ] && git -C "$CHECKOUT" rev-parse --verify -q "$VERSION^{commit}" >/dev/null 2>&1; then
    SRC_LOCAL=1
    BUILD_VERSION=$(git -C "$CHECKOUT" describe --tags --always "$VERSION")
  else
    BUILD_VERSION=$VERSION
    exists "https://github.com/$REPO/archive/$VERSION.tar.gz" || die "no $VERSION on github.com/$REPO"
  fi
}

get_source() {
  if [ -n "$SRC_LOCAL" ]; then
    git -C "$CHECKOUT" archive --format=tar.gz --prefix=berglas-ui/ -o "$WORK/src.tar.gz" "$VERSION" || return 1
  else
    fetch "https://github.com/$REPO/archive/$VERSION.tar.gz" "$WORK/src.tar.gz" || {
      echo "no $VERSION on github.com/$REPO"
      return 1
    }
  fi
  mkdir "$WORK/src" && tar -xzf "$WORK/src.tar.gz" -C "$WORK/src" --strip-components 1 || return 1
  if [ ! -x "$WORK/src/scripts/build-mac.sh" ]; then
    echo "$VERSION has no scripts/build-mac.sh; it predates the mac app"
    return 1
  fi
}

# from inside the unpacked source: npm --prefix pointing outside the current folder
# checks the wrong project and refuses the lock file
npm_ci() { (cd "$WORK/src/ui" && npm ci --no-audit --no-fund --loglevel=error); }

build_app() {
  (cd "$WORK/src" && UNIVERSAL=$UNIVERSAL VERSION=$BUILD_VERSION scripts/build-mac.sh) || return 1
  [ -d "$WORK/src/dist/$APP" ] || { echo "the build finished without dist/$APP"; return 1; }
}

do_source() {
  if [ -n "$SRC_LOCAL" ]; then sr_from="this checkout"; else sr_from="github.com/$REPO"; fi
  run "Getting the source ($VERSION) from $sr_from" "Got the source for $BUILD_VERSION" get_source
  run "Installing the ui's packages" "Installed the ui's packages" npm_ci
  run "Building the mac app" "Built the mac app ($BUILD)" build_app
  install_app "$WORK/src/dist/$APP"
}

# ---- the command line version -------------------------------------------------

prepare_binary() {
  need curl 'https://curl.se'
  need tar 'your package manager'
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 ||
    MISSING="$MISSING
    sha256sum or shasum: coreutils or perl, from your package manager"
  check_needs
  pick_version
  pick_bin_dest
  TARBALL="berglas-ui_${VERSION#v}_${OS}_${ARCH}.tar.gz"
  exists "$(asset "$VERSION" "$TARBALL")" || die "$VERSION has no $TARBALL; see https://github.com/$REPO/releases"
  TARGET=$DEST/berglas-ui
}

unpack_binary() {
  mkdir "$WORK/bin" && tar -xzf "$WORK/$TARBALL" -C "$WORK/bin" || return 1
  [ -f "$WORK/bin/berglas-ui" ] || { echo "$TARBALL has no berglas-ui"; return 1; }
}

place_binary() {
  mkdir -p "$DEST" || return 1
  cp "$WORK/bin/berglas-ui" "$DEST/.berglas-ui.new" && chmod 755 "$DEST/.berglas-ui.new" &&
    mv -f "$DEST/.berglas-ui.new" "$TARGET" || { rm -f "$DEST/.berglas-ui.new"; return 1; }
}

do_binary() {
  run "Downloading $TARBALL" "Downloaded $TARBALL" fetch "$(asset "$VERSION" "$TARBALL")" "$WORK/$TARBALL"
  run 'Checking its checksum' 'Checksum matches' download_and_verify checksums.txt "$WORK/$TARBALL" "$TARBALL"
  run 'Unpacking it' 'Unpacked it' unpack_binary
  run "Installing in $(tilde "$DEST")" "Installed $(tilde "$TARGET")" place_binary
}

# ---- docker -------------------------------------------------------------------

prepare_docker() {
  need docker 'https://docs.docker.com/get-docker/'
  check_needs
  docker info >/dev/null 2>&1 || die "Docker isn't running (docker info fails); start it and run this again"
  pick_version
  if [ -z "$DEMO" ] && [ -n "$ASK" ]; then
    choose pk_n 1 'Which secrets?' 'yours|through your gcloud login' 'demo|made-up secrets, no Google account; nothing is saved'
    [ "$pk_n" = 2 ] && DEMO=1
  fi
  if [ -z "$PORT" ]; then
    PORT=8080
    [ -n "$ASK" ] && ask PORT 8080 'Port on this machine' check_port
  else
    check_port "$PORT" >/dev/null || die "--port takes a number from 1 to 65535"
  fi
  TAG=${VERSION#v}
  if [ -n "$DEMO" ]; then NAME=berglas-ui-demo; else NAME=berglas-ui; fi
  if docker container inspect "$NAME" >/dev/null 2>&1; then OLD_CONTAINER=1; else OLD_CONTAINER=''; fi
  # the Google credentials the container uses: GOOGLE_APPLICATION_CREDENTIALS when
  # set, else asked in a terminal (gcloud's login by default), else gcloud's login
  GCLOUD_ADC=$HOME/.config/gcloud/application_default_credentials.json
  ADC=${GOOGLE_APPLICATION_CREDENTIALS:-$GCLOUD_ADC}
  if [ -z "$DEMO" ] && [ -n "$ASK" ] && [ -z "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]; then
    ask ADC "$(tilde "$GCLOUD_ADC")" 'Google credentials file' check_adc path
  fi
  ADC=$(abs_path "$ADC")
  # Docker would make a missing file into an empty folder; gcloud's own may come later
  if [ -z "$DEMO" ] && [ "$ADC" != "$GCLOUD_ADC" ] && [ ! -f "$ADC" ]; then
    die "no credentials file at $(tilde "$ADC") (GOOGLE_APPLICATION_CREDENTIALS); fix it or unset it"
  fi
}

abs_path() { # ~ expanded, and a relative path made absolute from the current folder
  ap_p=$(expand_home "$1")
  case $ap_p in /*) ;; *) ap_p=$PWD/$ap_p ;; esac
  printf '%s' "$ap_p"
}

check_adc() { # a credentials file that exists, or gcloud's own (it may come with a later login)
  ca_p=$(abs_path "$1")
  if [ "$ca_p" = "$GCLOUD_ADC" ] || [ -f "$ca_p" ]; then return 0; fi
  if [ -d "$ca_p" ]; then
    printf '  %s%s is a folder; give the credentials file in it.%s\n' "$Y" "$(tilde "$ca_p")" "$R"
  else
    printf '  %sNo file at %s.%s\n' "$Y" "$(tilde "$ca_p")" "$R"
  fi
  return 1
}

pull_image() { docker pull "$IMAGE:$TAG"; }

remove_container() { docker rm -f "$NAME"; }

start_container() {
  # the same hardening as docker/compose.yaml; loopback only, the same port on both
  # sides so the printed link is right
  if [ -n "$DEMO" ]; then
    set -- --rm
  else
    mkdir -p "$HOME/.berglas-ui" || return 1
    set -- --restart unless-stopped -v "$HOME/.berglas-ui:/home/berglas/.berglas-ui"
    if [ "$ADC" = "$GCLOUD_ADC" ]; then
      # gcloud's whole folder, so a later  gcloud auth application-default login  reaches it
      mkdir -p "$HOME/.config/gcloud" || return 1
      set -- "$@" -v "$HOME/.config/gcloud:/home/berglas/.config/gcloud:ro"
    else
      # another file: just that file, where gcloud's would be
      set -- "$@" -v "$ADC:/home/berglas/.config/gcloud/application_default_credentials.json:ro"
    fi
    # the gcloud files are readable by you only, so on Linux it runs as you
    [ "$OS" = linux ] && set -- "$@" --user "$(id -u):$(id -g)"
  fi
  set -- "$@" -e "BERGLAS_UI_LISTEN=0.0.0.0:$PORT" -p "127.0.0.1:$PORT:$PORT" \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true
  [ -n "$DEMO" ] && SC_ARGS=-demo || SC_ARGS=''
  # shellcheck disable=SC2086 # SC_ARGS is empty or one word
  # berglas-ui.localhost may resolve to ::1 first, so IPv6 too where Docker has it
  docker run -d --name "$NAME" -p "[::1]:$PORT:$PORT" "$@" "$IMAGE:$TAG" $SC_ARGS && return 0
  echo "retrying without IPv6 ([::1]:$PORT)"
  docker rm -f "$NAME" >/dev/null 2>&1
  # shellcheck disable=SC2086
  docker run -d --name "$NAME" "$@" "$IMAGE:$TAG" $SC_ARGS
}

wait_link() { # the link or address the core prints once it listens
  wl_i=0
  while [ "$wl_i" -lt 60 ]; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != true ]; then
      echo "the container stopped:"
      docker logs --tail 30 "$NAME" 2>&1
      return 1
    fi
    LINK=$(docker logs "$NAME" 2>&1 | grep -o 'http://[^ ]*' | tail -n 1)
    [ -n "$LINK" ] && return 0
    sleep 0.5
    wl_i=$((wl_i + 1))
  done
  echo "no link in the container's output after 30 seconds"
  return 1
}

do_docker() {
  run "Pulling $IMAGE:$TAG" "Pulled $IMAGE:$TAG" pull_image
  if [ -n "$OLD_CONTAINER" ]; then
    run "Removing the old $NAME container" "Removed the old $NAME container" remove_container
  fi
  run "Starting $NAME" "Started $NAME" start_container
  run 'Waiting for it to listen' 'Listening' wait_link
}

# ---- summary ------------------------------------------------------------------

row() { printf '    %s%-10s%s %s\n' "$D" "$1" "$R" "$2"; }

summary() {
  printf '\n'
  rule 54 Summary
  case $MODE in
    app | source)
      if [ "$MODE" = app ]; then
        row Install "the mac app ($VERSION, from the .dmg)"
        [ -z "$DMG_SUM" ] && row Checksum "${Y}none published for $VERSION; can't verify the .dmg$R"
      else
        row Install 'the mac app, built from source'
        row Version "$BUILD_VERSION"
        row Build "$BUILD"
      fi
      row Into "$(tilde "$TARGET")"
      if [ -e "$TARGET" ]; then row Replaces "the installed one ($(app_version "$TARGET"))"; fi
      if app_running; then row Quits 'the running berglas-ui first'; fi
      if [ -n "$OPEN" ]; then row Then 'opens it'; fi
      ;;
    binary)
      row Install "the berglas-ui command ($VERSION, $OS_NAME $ARCH)"
      row Into "$(tilde "$TARGET")"
      if [ -e "$TARGET" ]; then row Replaces 'the one there'; fi
      ;;
    docker)
      row Image "$IMAGE:$TAG"
      if [ -n "$DEMO" ]; then
        row Container "$NAME: made-up secrets, removed when stopped"
      else
        row Container "$NAME, restarts with Docker"
        # the exact credentials file, and where that choice came from
        if [ -n "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]; then sm_from='from GOOGLE_APPLICATION_CREDENTIALS'
        elif [ "$ADC" != "$GCLOUD_ADC" ]; then sm_from='the file you chose'
        elif [ -f "$ADC" ]; then sm_from="gcloud's login"
        else sm_from="gcloud's login, not signed in yet"; fi
        row 'Google ADC' "$(tilde "$ADC") (read-only; $sm_from)"
        row Data "~/.berglas-ui"
      fi
      if [ -n "$OLD_CONTAINER" ]; then row Replaces "the existing $NAME container"; fi
      if [ -n "$DEMO" ]; then sm_host=127.0.0.1; else sm_host=berglas-ui.localhost; fi
      row Address "http://$sm_host:$PORT (this machine only)"
      ;;
  esac
  rule 54 ''
  if [ "$MODE" = app ] && [ -z "$DMG_SUM" ]; then
    warn "$VERSION doesn't publish a checksum for its .dmg, so the download can't be checked."
  fi
}

# whether the summary changes something already there
replaces() {
  case $MODE in
    app | source) [ -e "$TARGET" ] || app_running ;;
    binary) [ -e "$TARGET" ] ;;
    docker) [ -n "$OLD_CONTAINER" ] ;;
  esac
}

go_ahead() {
  if [ -n "$ASK" ]; then
    confirm 'Is this correct?' || die 'nothing was changed'
    printf '\n'
    return 0
  fi
  # without a terminal, replacing something or an unverified download needs --yes
  if [ -z "$YES" ]; then
    replaces && die "this replaces what's installed; rerun with --yes (or in a terminal to be asked)"
    [ "$MODE" = app ] && [ -z "$DMG_SUM" ] &&
      die "the .dmg can't be checked; rerun with --yes (or in a terminal to be asked), or use --from-source"
  fi
  printf '\n'
  return 0
}

# ---- the end ------------------------------------------------------------------

on_path() { case ":$PATH:" in *":$1:"*) return 0 ;; esac; return 1; }

finish() {
  printf '\n'
  case $MODE in
    app | source)
      say "  ${G}${B}berglas-ui is installed${R} in $(tilde "$TARGET")."
      if [ -n "$OPEN" ]; then open "$TARGET"; else note "open it:  open \"$TARGET\""; fi
      [ -f "$HOME/.config/gcloud/application_default_credentials.json" ] ||
        note "sign in to Google once first:  gcloud auth application-default login"
      ;;
    binary)
      say "  ${G}${B}berglas-ui is installed${R} in $(tilde "$TARGET")."
      fi_cmd=berglas-ui
      if ! on_path "$DEST"; then
        fi_cmd=$TARGET
        warn "$(tilde "$DEST") is not on your PATH. To add it:"
        note "echo 'export PATH=\"$DEST:\$PATH\"' >> ~/.profile"
      fi
      note "start it:  $fi_cmd -open"
      note "try it without a Google account:  $fi_cmd -demo -open"
      [ -f "$HOME/.config/gcloud/application_default_credentials.json" ] ||
        note "sign in to Google once first:  gcloud auth application-default login"
      ;;
    docker)
      say "  ${G}${B}berglas-ui is running${R} in Docker ($NAME)."
      case $LINK in
        */auth\?*)
          if docker logs "$NAME" 2>&1 | grep -q 'no passkey registered'; then
            say "  Open this link once to register a passkey; it stops working after that:"
          else
            say "  Open this link; it carries this session's access token:"
          fi
          printf '\n    %s%s%s\n\n' "$C$B" "$LINK" "$R"
          ;;
        *) say "  Open $C$B$LINK$R and sign in with your passkey." ;;
      esac
      if [ -n "$DEMO" ]; then
        note "stop it:  docker stop $NAME  (nothing is kept)"
      else
        note "bookmark http://berglas-ui.localhost:$PORT and sign in with the passkey from then on"
        note "the link again:  docker logs $NAME"
        note "stop it:  docker stop $NAME     start it:  docker start $NAME"
        [ -f "$ADC" ] || warn "no gcloud login found; run  gcloud auth application-default login  and then  docker restart $NAME"
      fi
      ;;
  esac
}

cleanup() {
  [ -n "${RUN_PID:-}" ] && kill "$RUN_PID" 2>/dev/null
  [ -n "${MOUNTED:-}" ] && [ -d "$MOUNTED/$APP" ] && hdiutil detach -quiet -force "$MOUNTED" 2>/dev/null
  [ -n "${NEW:-}" ] && rm -rf "$NEW"
  [ -n "${WORK:-}" ] && rm -rf "$WORK"
  [ -z "${KEEP_LOG:-}" ] && [ -n "${LOG:-}" ] && rm -f "$LOG"
  printf '%s' "${SHOW:-}"
}

main() {
  set -u
  MODE='' VERSION='' DEST='' UNIVERSAL='' PORT='' DEMO='' OPEN='' YES=''
  MISSING='' RUN_PID='' MOUNTED='' NEW='' WORK='' LOG='' KEEP_LOG='' LINK='' DMG_SUM=1 OLD_CONTAINER=''
  while [ $# -gt 0 ]; do
    case $1 in
      --app) MODE=app ;;
      --from-source) MODE=source ;;
      --binary) MODE=binary ;;
      --docker) MODE=docker ;;
      --version | --dest | --port)
        [ $# -ge 2 ] && [ -n "$2" ] || { echo "error: $1 needs a value" >&2; exit 2; }
        case $1 in --version) VERSION=$2 ;; --dest) DEST=$2 ;; --port) PORT=$2 ;; esac
        shift
        ;;
      --universal) UNIVERSAL=1 ;;
      --demo) DEMO=1 ;;
      --open) OPEN=1 ;;
      -y | --yes) YES=1 ;;
      -h | --help) usage; exit 0 ;;
      *) echo "error: unknown option $1 (see --help)" >&2; exit 2 ;;
    esac
    shift
  done
  if [ -n "$VERSION" ] && [ "$MODE" != source ]; then
    check_ref "$VERSION" >/dev/null || { echo "error: --version $VERSION is not a release tag" >&2; exit 2; }
  fi

  ui_setup
  detect
  if can_ask; then ASK=1; else ASK=''; fi

  printf '\n  %sberglas-ui installer%s  %s%s %s %s%s\n' "$B" "$R" "$D" "$OS_NAME" "$DOT" "$ARCH_NAME" "$R"
  [ -z "$ASK" ] && [ -z "$YES" ] && note 'no terminal to ask in: using the defaults and the options given'

  pick_mode
  case $MODE in
    app) prepare_app ;;
    source) prepare_source ;;
    binary) prepare_binary ;;
    docker) prepare_docker ;;
  esac

  summary
  go_ahead

  trap cleanup EXIT
  trap 'printf "\n"; KEEP_LOG=1; die "stopped; the log is in $LOG"' INT TERM
  mn_tmp=${TMPDIR:-/tmp}
  mn_tmp=${mn_tmp%/}
  WORK=$(mktemp -d "$mn_tmp/berglas-ui-install.XXXXXX") || die "couldn't create a temporary folder"
  LOG=$(mktemp "$mn_tmp/berglas-ui-install-log.XXXXXX") || die "couldn't create a log file"

  case $MODE in
    app) do_app ;;
    source) do_source ;;
    binary) do_binary ;;
    docker) do_docker ;;
  esac
  finish
}

main "$@"
