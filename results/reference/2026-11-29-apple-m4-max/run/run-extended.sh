#!/bin/bash
# Overnight extended study: passes one after another, resumable. A finished step is skipped,
# an unfinished one is moved aside (kept) and repeated; a step is tried twice at most.
# Runs on the macOS host; every measurement runs in Docker through the benchmark runner.
#   bash run-extended.sh            (ROOT, PASSES, REQUIRED, MODE_MAIN, MODE_HEAD, ONLY can override)
set -u
REPO=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$REPO" || exit 1
ROOT=${ROOT:-results/local/extended-2026-11-29}
PASSES=${PASSES:-5}            # planned passes
REQUIRED=${REQUIRED:-4}        # passes always run; later ones only if started within LIMIT seconds
LIMIT=${LIMIT:-16200}          # 4.5 h after the start
MODE_MAIN=${MODE_MAIN:-extended}
MODE_HEAD=${MODE_HEAD:-extended-headroom}
ORDERS=(
  go,nest,dotnet,kotlin,rust,java,php,python
  python,php,java,rust,kotlin,dotnet,nest,go
  rust,java,php,python,go,nest,dotnet,kotlin
  kotlin,dotnet,nest,go,python,php,java,rust
  dotnet,kotlin,rust,java,php,python,go,nest
)
mkdir -p "$ROOT"
LOG="$ROOT/orchestrator.log"
log() { echo "[$(date '+%F %T')] $*" >> "$LOG"; }
[ -f "$ROOT/.started" ] || date +%s > "$ROOT/.started"
START=$(cat "$ROOT/.started")

# Host activity outside Docker, every 30 s: CPU % of Docker/VM processes, of all others, top three others.
monitor() {
  [ -f "$ROOT/host-activity.tsv" ] || printf 'time\tdocker_cpu_pct\tother_cpu_pct\ttop_other\n' > "$ROOT/host-activity.tsv"
  while :; do
    ps -A -r -o %cpu=,comm= | awk -v t="$(date '+%F %T')" '
      { c = $1; $1 = ""; n = $0; sub(/^ +/, "", n); sub(/.*\//, "", n)
        if (n ~ /[Dd]ocker|Virtualization|vpnkit/) d += c
        else if (n != "ps" && n != "awk") { o += c; if (k < 3 && c > 0) { top = top sprintf(" %s:%.0f", n, c); k++ } } }
      END { printf "%s\t%.0f\t%.0f\t%s\n", t, d, o, top }' >> "$ROOT/host-activity.tsv"
    sleep 30
  done
}

step() { # <dir> <file that marks completion> <runner arguments...>
  local dir=$1 done=$2
  shift 2
  if [ -f "$dir/$done" ]; then log "skip $dir: complete"; return 0; fi
  for attempt in 1 2; do
    if [ -e "$dir" ]; then mv "$dir" "$dir.incomplete-$(date +%H%M%S)"; fi
    log "start $dir (attempt $attempt)"
    if HOST_REPO="$REPO" HOST_INFO="$(sh benchmarks/host-info.sh)" docker compose --profile bench run --rm -T bench \
      node benchmarks/run.mjs "$@" --out "$dir" >> "$dir.log" 2>&1; then
      log "done $dir"
      return 0
    fi
    log "FAILED $dir (attempt $attempt): $(tail -n 3 "$dir.log" | tr '\n' ' ' | cut -c1-400)"
  done
  return 1
}

# One line per pass: wrong answers, dropped requests, foreign container load. Not an analysis.
check() {
  node -e '
    const fs = require("fs"); const f = process.argv[1];
    if (!fs.existsSync(f)) { console.log("  check: no " + f); process.exit(); }
    const h = JSON.parse(fs.readFileSync(f, "utf8")); let bad = 0, dropped = 0, quiet = 0;
    for (const b of Object.values(h.backends)) for (const s of b.sessions) {
      quiet = Math.max(quiet, s.quiet?.foreignCpuCores ?? 0);
      for (const p of s.phases) { bad += p.badResponses + Math.round(p.failedRate * p.requests); dropped = Math.max(dropped, p.droppedIterations); } }
    console.log(`  check ${f}: wrong or failed responses ${bad}, max dropped iterations ${dropped}, max foreign CPU ${quiet} cores`);
  ' "$1" >> "$LOG" 2>&1
}

monitor &
MON=$!
trap 'kill $MON 2>/dev/null' EXIT
[ -f "$ROOT/images.txt" ] || docker image ls --no-trunc --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -E '^mortgage-lab/|k6|nginx' | sort > "$ROOT/images.txt"
log "begin: up to $PASSES passes ($REQUIRED required), modes $MODE_MAIN / $MODE_HEAD"
for ((i = 1; i <= PASSES; i++)); do
  elapsed=$(($(date +%s) - START))
  if ((i > REQUIRED && elapsed > LIMIT)); then log "pass $i not started: $((elapsed / 60)) min elapsed (limit $((LIMIT / 60)))"; break; fi
  order=${ONLY:-${ORDERS[$(((i - 1) % ${#ORDERS[@]}))]}}
  mkdir -p "$ROOT/pass-$i"
  log "pass $i: $order"
  step "$ROOT/pass-$i/main" compute.json http compute --mode "$MODE_MAIN" --backends "$order" || log "pass $i main: given up"
  check "$ROOT/pass-$i/main/http.json"
  step "$ROOT/pass-$i/headroom" http.json http --mode "$MODE_HEAD" || log "pass $i headroom: given up"
  check "$ROOT/pass-$i/headroom/http.json"
done
make down > /dev/null 2>&1
log "end: $((($(date +%s) - START) / 60)) min since the start"
date +%s > "$ROOT/.finished"
