#!/bin/sh
# Runs the JVM warm-up diagnostic (jvm-warmup.mjs) on the Linux machine of the AMD study, as root, from any
# directory; long, so start it in tmux. Same set-up as the main passes (`make benchmark`): the host monitor
# records the activity outside the benchmark in <out>/host-activity.tsv and puts the containers into one
# cgroup slice, and the runner image drives the containers.
#
# System timers that could start background work (package updates, log rotation, disk trim and the like)
# are stopped (not disabled) for the run and always started again: on exit, on Ctrl-C or kill, and, if this
# script is killed without running its trap, by a transient systemd timer after 6 hours.
#
#   sh run.sh [out dir, relative to the repository]      (default: results/local/jvm-warmup-diagnostic)
#   SMOKE=1 sh run.sh <out dir>                          (one short logged session, to check the set-up)
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../../.." || exit 1
OUT=${1:-results/local/jvm-warmup-diagnostic}
SCRIPT=${here#"$(pwd)/"}/jvm-warmup.mjs
mkdir -p "$OUT/run"
LOG=$OUT/run/run.log
log() { echo "[$(date -u '+%F %T') UTC] $*" >> "$LOG"; }

TIMERS="apt-daily.timer apt-daily-upgrade.timer fwupd-refresh.timer man-db.timer motd-news.timer update-notifier-download.timer update-notifier-motd.timer dpkg-db-backup.timer logrotate.timer fstrim.timer e2scrub_all.timer sysstat-summary.timer"
active=$(for t in $TIMERS; do systemctl is-active -q "$t" && echo "$t"; done)
echo "$active" > "$OUT/run/timers-stopped.txt"
systemctl list-timers --all --no-pager > "$OUT/run/timers-before.txt"
restore() {
  [ -n "$active" ] && systemctl start $active
  log "timers started again: $(for t in $active; do printf '%s=%s ' "$t" "$(systemctl is-active "$t")"; done)"
  systemctl stop mlb-restore-timers-diag.timer > /dev/null 2>&1
}
trap restore EXIT
trap 'log "interrupted"; exit 130' INT TERM HUP
systemctl stop mlb-restore-timers-diag.timer > /dev/null 2>&1
[ -n "$active" ] && systemd-run --quiet --unit=mlb-restore-timers-diag --on-active=6h systemctl start $active
[ -n "$active" ] && systemctl stop $active
log "timers stopped: $(echo $active); fallback restore: $(systemctl is-active mlb-restore-timers-diag.timer)"

log "start: $SCRIPT --out $OUT${SMOKE:+ --smoke}"
HOST_REPO="$(pwd)" HOST_INFO="$(sh benchmarks/host-info.sh)" sh benchmarks/host-monitor.sh "$OUT" \
  docker compose --profile bench run --rm -T bench node "$SCRIPT" --out "$OUT" ${SMOKE:+--smoke} >> "$OUT/run/diagnostic.log" 2>&1
rc=$?
log "diagnostic exit $rc"
exit $rc
