#!/bin/sh
# Runs a command while recording how busy the host is outside the benchmark, every 30 s, in
# <results dir>/host-activity.tsv (CPU in percent of one core: 100 = one core; no process names).
#
# macOS (Docker Desktop): the benchmark runs inside the Docker VM, so the file has the CPU use of the
#   Docker Desktop processes and of all other processes; the command runs under `caffeinate` so the
#   machine does not sleep.
# Linux: the benchmark's containers run in one cgroup slice (MLB_CGROUP_PARENT, passed to the runner,
#   kept alive for the whole run so its CPU counter includes every container that ran in it). The file
#   has the CPU use of that slice plus the Docker daemons, of all other tasks, the CPU steal time
#   (time the hypervisor gave the VM's vCPUs to something else) and interrupt time, from /proc/stat
#   and the cgroup counters. Needs root (systemd-run) for the slice; otherwise only steal is reliable.
#
#   sh benchmarks/host-monitor.sh <results dir> <command> [arguments...]
dir=$1
shift
case "$(uname)" in
Darwin)
  mkdir -p "$dir"
  out="$dir/host-activity.tsv"
  [ -f "$out" ] || printf 'time_utc\tdocker_cpu_pct\tother_cpu_pct\n' > "$out"
  (
    while :; do
      ps -A -o %cpu=,comm= | awk -v t="$(date -u '+%F %T')" '
        { c = $1; $1 = ""; n = $0; sub(/^ +/, "", n); sub(/.*\//, "", n)
          if (n ~ /[Dd]ocker|Virtualization|vpnkit/) d += c
          else if (n != "ps" && n != "awk") o += c }
        END { printf "%s\t%.0f\t%.0f\n", t, d, o }' >> "$out"
      sleep 30
    done
  ) &
  monitor=$!
  trap 'kill $monitor 2>/dev/null' EXIT INT TERM
  caffeinate -ims "$@"
  ;;
Linux)
  mkdir -p "$dir"
  out="$dir/host-activity.tsv"
  slice=${MLB_CGROUP_PARENT:-mortgagelab.slice}
  export MLB_CGROUP_PARENT="$slice"
  cg=/sys/fs/cgroup
  hz=$(getconf CLK_TCK)
  [ -f "$out" ] || printf 'time_utc\tdocker_cpu_pct\tother_cpu_pct\tsteal_cpu_pct\tirq_cpu_pct\n' > "$out"
  # Keep the slice alive between containers, so its cumulative counter is never reset.
  systemd-run --quiet --scope --slice="$slice" sleep infinity > /dev/null 2>&1 &
  keeper=$!
  usage() { if [ -f "$1" ]; then awk '$1 == "usage_usec" { print $2 }' "$1"; else echo 0; fi; }
  # nanoseconds, user+nice+system and steal and irq+softirq (jiffies), slice and daemons (µs)
  sample() {
    printf '%s %s %s %s %s\n' "$(date +%s%N)" "$(head -1 /proc/stat | awk '{ print $2 + $3 + $4, $9, $7 + $8 }')" \
      "$(usage $cg/$slice/cpu.stat)" "$(usage $cg/system.slice/docker.service/cpu.stat)" "$(usage $cg/system.slice/containerd.service/cpu.stat)"
  }
  (
    prev=$(sample)
    while sleep 30; do
      cur=$(sample)
      echo "$prev $cur" | awk -v hz="$hz" -v t="$(date -u '+%F %T')" '{
        s = ($8 - $1) / 1e9
        tasks = ($9 - $2) / hz / s * 100; steal = ($10 - $3) / hz / s * 100; irq = ($11 - $4) / hz / s * 100
        slice = ($12 >= $5 ? $12 - $5 : $12)
        docker = (slice + ($13 - $6) + ($14 - $7)) / 1e6 / s * 100
        other = tasks - docker; if (other < 0) other = 0
        printf "%s\t%.0f\t%.0f\t%.1f\t%.0f\n", t, docker, other, steal, irq }' >> "$out"
      prev=$cur
    done
  ) &
  monitor=$!
  trap 'kill $monitor $keeper 2>/dev/null' EXIT INT TERM
  "$@"
  ;;
*)
  exec "$@"
  ;;
esac
