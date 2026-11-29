# Protocol of the run on the second machine

The decisions below were made before the first pass, after a preparation stage on the same machine
(images, functional checks, a one-pass test run); this document records them for publication and lists
what happened afterwards. The measurement protocol is the [main reference's](../2026-11-29-apple-m4-max/protocol.md)
without changes: [`benchmarks/config/full.json`](../../../benchmarks/config/full.json), with its 90 s of
load before the first measured phase.

## Goal

Run the full protocol of the main reference on an x86-64 machine to see which results depend on the
machine: the ranking of the stacks, the ratios between them, scaling, warm-up, memory, cold start and the
in-process arithmetic. The two runs are summarised separately and compared only through ratios; their
values are never pooled.

## Environment

- Proxmox VE host with an AMD Ryzen 7 H 255 (8 cores, 16 threads). A KVM virtual machine with 14 vCPUs
  (CPU type `host`, not pinned to host cores) and 32 GiB; Ubuntu 24.04.5 LTS, kernel 6.8.0-151-generic,
  cgroup v2 with the systemd driver; Docker Engine 29.10.1. The host's and the VM's configuration was not
  changed for the run.
- The production and benchmark images were built on the VM for amd64 from the same Dockerfiles and the
  same base images (the same digests); their IDs are in [`run/images.txt`](run/images.txt). Implementations,
  runtimes and dependencies are those of the main reference.
- Functional checks (`make research-functional`) ran on the VM with the same images before the passes
  ([`functional/`](functional/)).

## Set-up specific to Linux

These change what is recorded, not what is measured:

- **Host monitor.** [`benchmarks/host-monitor.sh`](../../../benchmarks/host-monitor.sh) runs the
  measurement containers in one cgroup slice (`--cgroup-parent mortgagelab.slice`; the same CPU and memory
  limits) and records every 30 s the CPU use of that slice and the Docker daemons, of all other tasks
  (from `/proc/stat`), the CPU steal time and the interrupt time.
- **Background jobs.** Twelve systemd timers that start background work (package lists and upgrades,
  firmware checks, `man-db`, log rotation, `fstrim`, `e2scrub`, the `sysstat` summary and the like) were
  stopped for the run and started again afterwards, with a fallback timer in case the script was killed
  ([`run/timers-stopped.txt`](run/timers-stopped.txt), [`run/stage2.log`](run/stage2.log)). The `sysstat`
  collection itself kept running as an independent record ([`run/sar-cpu.txt`](run/sar-cpu.txt)).
- **Memory parts.** Every session records the parts of its idle memory from `memory.stat` (anonymous,
  file, shared memory, active and inactive file cache, kernel memory). The main reference did not record
  them.
- **Registry limits.** Docker Hub's anonymous pull limit stopped one preparation step; the nginx image was
  then pulled from `mirror.gcr.io` (its index digest equals the main reference's), and the run was started
  with `make -o images benchmark MODE=full`, which skips the images step (the images already existed and
  were not rebuilt).

## Session protocol, passes, validity criteria, processing

Exactly as in the [main reference's protocol](../2026-11-29-apple-m4-max/protocol.md): every backend in a
fresh container at 2 vCPUs (cpuset 2–3), then 1 vCPU (cpuset 2), 1 GiB; 30 s of mixed load, six 10 s
calculation windows, the fixed rate (2,000 or 1,000 requests per second, 30 s), `GET` (15 s) and the
calculation (20 s) at 32 connections; k6 on vCPUs 4–11; the nginx ceiling, the headroom check (k6 on
4–13) and one in-process run in every pass; five passes in the same five orders; the same exclusion rules
and flags; medians, ranges of the passes and the overlap rule. The run was driven by
`make -o images benchmark MODE=full` from [`run/run-study.sh`](run/run-study.sh).

## Outcome and deviations

- All five passes ran (13:07–17:31 UTC, 15,875 s of measurements). Nothing was excluded: no wrong or
  failed response, no dropped request, other containers at 0.00 cores before every block, activity
  outside the benchmark at most 2% of one core, CPU steal at most 3.8%.
- Flags: Rust's `GET` at 2 vCPUs (92% of the ceiling, k6 on 7.5 of 8 vCPUs; a lower bound); warm-up spread
  above 5% in five sessions (.NET at 2 vCPUs in passes 3–5 and at 1 vCPU in pass 1, PHP at 2 vCPUs in
  pass 2); drift above ±5% in eight sessions (Kotlin at 1 vCPU in every pass, +7.1% to +10.6%; Kotlin at
  2 vCPUs in passes 1, 2 and 5, −5.8% to −11.6%). The flagged values are published unchanged.
- **Memory.** The comparisons use the 1-vCPU values, as decided for the main reference after its run; on
  this machine the 2-vCPU values differ from them by at most 2.5 MiB.
- **After the run:** a separate diagnostic of the JVM warm-up (Java and Kotlin, 240 s of warm-up, runtime
  logs, control runs without logs; [`diagnostics/jvm-warmup/`](diagnostics/jvm-warmup/README.md)). It is
  not part of the main data.
- The timers were started again at 17:31:54 UTC; each was active afterwards.
