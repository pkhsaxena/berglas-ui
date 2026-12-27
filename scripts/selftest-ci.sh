#!/usr/bin/env bash
# Runs the mac app's self-tests as CI does: full and layout, on every skin,
# each in demo mode with its own log. Fails if any run fails or never reports.
#
#   scripts/selftest-ci.sh [path/to/berglas-ui.app]   default dist/berglas-ui.app
#
# The full self-test overwrites the clipboard. Logs go to $SELFTEST_LOGS
# (default dist/selftest-logs): one .out (the steps and the report) and one
# .err (the app's log) per run, plus a screenshot of any run that hung.
set -uo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
APP=${1:-$ROOT/dist/berglas-ui.app}
BIN=$APP/Contents/MacOS/berglas-ui
LOGS=${SELFTEST_LOGS:-$ROOT/dist/selftest-logs}
# the app gives up after 300 s on its own; this is for an app that hangs harder
LIMIT=360
# a full run takes about 50 s with its window in view. WebKit runs a hidden
# page's timers about once a second, and a run then takes about 280 s:
# warn well before the app's own limit
SLOW=150

[[ -x $BIN ]] || { echo "error: no app at $APP (build it with scripts/build-mac.sh)" >&2; exit 1; }
mkdir -p "$LOGS"

# runs the app, kills it after LIMIT seconds (screenshot first), returns its exit code
run() { # run <name> <mode> <skin>
  BERGLAS_UI_DEMO=1 BERGLAS_UI_SELFTEST=$2 BERGLAS_UI_SKIN=$3 "$BIN" >"$LOGS/$1.out" 2>"$LOGS/$1.err" &
  local pid=$!
  # the sleep is killed with the watchdog: left behind, it would hold this
  # script's output open for the rest of LIMIT after the script ends
  (
    sleep "$LIMIT" &
    trap 'kill $! 2>/dev/null; exit 0' TERM
    wait $!
    if kill -0 "$pid" 2>/dev/null; then
      screencapture -x "$LOGS/$1-hung.png" 2>/dev/null
      kill "$pid"
    fi
  ) >/dev/null 2>&1 &
  local watch=$!
  wait "$pid"
  local rc=$?
  kill "$watch" 2>/dev/null
  wait "$watch" 2>/dev/null
  return "$rc"
}

# the failed checks from a run's report line, one per line (demo data only)
failures() { # failures <out file>
  python3 -I - "$1" <<'PY'
import json, sys
for line in open(sys.argv[1], errors="replace"):
    if line.startswith("SELFTEST ["):
        for c in json.loads(line[len("SELFTEST "):]):
            if not c.get("ok"):
                print(f"  - {c.get('name')}: {str(c.get('detail', ''))[:300]}")
PY
}

failed=0
summary=""
for skin in native terminal; do
  for mode in full layout; do
    name=$mode-$skin
    start=$SECONDS
    run "$name" "$mode" "$skin"
    rc=$?
    took=$((SECONDS - start))
    checks="no report"
    if grep -q '^SELFTEST \[' "$LOGS/$name.out"; then
      checks="$(python3 -I -c 'import json,sys; print(len(json.loads(sys.stdin.readline()[len("SELFTEST "):])))' < <(grep -m1 '^SELFTEST \[' "$LOGS/$name.out")) checks"
    fi
    # judged on the report too, not only the exit code: a run that ends 0
    # without a report, or with a failed check in it, has still failed
    bad=$(failures "$LOGS/$name.out")
    if [[ $rc -eq 0 && $checks != "no report" && -z $bad ]]; then
      result="passed"
    else
      result="FAILED (exit $rc)"
      failed=1
      rc=${rc/#0/1}
    fi
    line="$name: $result in ${took}s, $checks"
    echo "$line"
    summary+="- $line"$'\n'
    if [[ $rc -ne 0 ]]; then
      grep -h 'SELFTEST timeout' "$LOGS/$name.out" || true
      [[ -f $LOGS/$name-hung.png ]] && echo "  hung: killed after ${LIMIT}s, screenshot $name-hung.png"
      failures "$LOGS/$name.out"
      echo "  last steps:"
      grep 'SELFTEST step:' "$LOGS/$name.out" | tail -3 | sed 's/^/    /'
    fi
    if [[ $mode == full && $took -gt $SLOW ]]; then
      echo "::warning::$name took ${took}s (about 50 s when the window is in view): the page's timers were probably throttled"
    fi
  done
done

if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
  printf '### Mac app self-tests\n\n%s' "$summary" >>"$GITHUB_STEP_SUMMARY"
fi
exit "$failed"
