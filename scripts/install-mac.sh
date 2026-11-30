#!/bin/sh
# Moved to scripts/install.sh --from-source, which builds the mac app and installs it
# (it asks what to build; --help lists the options). This stays so that old links and
# commands keep working; --ref becomes --version and --remote is no longer needed.
set -eu
n=$#
while [ "$n" -gt 0 ]; do
  a=$1
  shift
  n=$((n - 1))
  case $a in
    --ref) a=--version ;;
    --remote) continue ;;
  esac
  set -- "$@" "$a"
done
# next to it when run as a file; piped (curl | zsh), $0 is the shell
case $0 in
  */install-mac.sh)
    if [ -f "$(dirname "$0")/install.sh" ]; then exec sh "$(dirname "$0")/install.sh" --from-source "$@"; fi
    ;;
esac
curl -fsSL https://raw.githubusercontent.com/pkhsaxena/berglas-ui/main/scripts/install.sh |
  sh -s -- --from-source "$@"
