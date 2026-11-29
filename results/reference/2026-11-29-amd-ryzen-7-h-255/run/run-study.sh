#!/bin/sh
# Stage 2: the main AMD x86-64 study, five passes of the full protocol (run in tmux).
# Resumable: run again with the same OUT; finished passes are kept by the runner.
cd "$REPOSITORY" || exit 1   # the repository on the machine (a local path in the original script)
OUT=results/local/amd-x86-64-2026-11-29
mkdir -p "$OUT/run"
LOG=$OUT/run/stage2.log
log() { echo "[$(date -u '+%F %T') UTC] $*" >> "$LOG"; }

# Timers that could start background work; stopped (not disabled) for the run and always started again.
TIMERS="apt-daily.timer apt-daily-upgrade.timer fwupd-refresh.timer man-db.timer motd-news.timer update-notifier-download.timer update-notifier-motd.timer dpkg-db-backup.timer logrotate.timer fstrim.timer e2scrub_all.timer sysstat-summary.timer"
active=$(for t in $TIMERS; do systemctl is-active -q "$t" && echo "$t"; done)
echo "$active" > "$OUT/run/timers-stopped.txt"
restore() {
  [ -n "$active" ] && systemctl start $active
  log "timers started again: $(for t in $active; do printf '%s=%s ' "$t" "$(systemctl is-active "$t")"; done)"
  systemctl stop mlb-restore-timers.timer > /dev/null 2>&1
}
trap restore EXIT
trap 'log "interrupted"; exit 130' INT TERM HUP
# Fallback if this script is killed without running its trap: systemd starts the timers after 10 h.
systemctl stop mlb-restore-timers.timer > /dev/null 2>&1
[ -n "$active" ] && systemd-run --quiet --unit=mlb-restore-timers --on-active=10h systemctl start $active
[ -n "$active" ] && systemctl stop $active
log "timers stopped: $(echo $active); fallback restore: $(systemctl is-active mlb-restore-timers.timer)"

# State before the run.
{ date -u; uname -a; lscpu; free -m; df -h /; docker version; docker info; } > "$OUT/run/system-before.txt" 2>&1
docker image ls --no-trunc --digests > "$OUT/run/images.txt"
grep -ohE "resolve [^ ]+@sha256:[0-9a-f]{64}" results/local/amd-preliminary/images.log results/local/amd-preliminary/functional.log 2>/dev/null | sort -u > "$OUT/run/base-images-resolved-at-build.txt"
systemctl list-timers --all --no-pager > "$OUT/run/timers-before.txt"

log "start: make -o images benchmark MODE=full OUT=$OUT"
{ time make -o images benchmark MODE=full OUT=$OUT; } >> "$OUT/run/benchmark.log" 2>&1
rc=$?
log "benchmark exit $rc"

sar -u ALL -f "/var/log/sysstat/sa$(date -u +%d)" > "$OUT/run/sar-cpu.txt" 2>&1
df -h / >> "$LOG"
exit $rc
