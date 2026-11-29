#!/bin/sh
# Prints the host hardware and OS as JSON for the benchmark metadata. No host name,
# user name or path is collected.
os=$(uname -s)
arch=$(uname -m)
if [ "$os" = Darwin ]; then
  cpu=$(sysctl -n machdep.cpu.brand_string 2>/dev/null)
  cpus=$(sysctl -n hw.ncpu 2>/dev/null)
  mem=$(sysctl -n hw.memsize 2>/dev/null)
  version="macOS $(sw_vers -productVersion 2>/dev/null)"
else
  cpu=$(grep -m1 'model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2 | sed 's/^ *//')
  [ -n "$cpu" ] || cpu=$(lscpu 2>/dev/null | sed -n 's/^Model name: *//p' | head -1)
  cpus=$(nproc 2>/dev/null)
  mem=$(awk '/MemTotal/ {print $2 * 1024}' /proc/meminfo 2>/dev/null)
  version=$( (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || uname -r)
fi
printf '{"os":"%s","osVersion":"%s","arch":"%s","cpu":"%s","logicalCpus":%s,"memoryBytes":%s}\n' \
  "$os" "$version" "$arch" "${cpu:-unknown}" "${cpus:-null}" "${mem:-null}"
