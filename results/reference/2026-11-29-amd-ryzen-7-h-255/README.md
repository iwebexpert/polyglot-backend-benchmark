# Second machine: AMD Ryzen 7 H 255, 29 November 2026

The protocol of the [main reference](../2026-11-29-apple-m4-max/README.md), run on an x86-64 machine:
raw data, generated tables in `summary.md`, CSV in `csv/` and charts in `charts/`. Measured on
29 November 2026 from 13:07 to 17:31 UTC (4 h 25 min), five independent passes in a KVM virtual machine;
outside the benchmark the VM used at most 2% of one core during the passes. The protocol, the set-up and what differs from the main reference:
[protocol.md](protocol.md). The two machines side by side: [docs/platforms.md](../../../docs/platforms.md).

| | |
| --- | --- |
| Machine | Proxmox VE host with an AMD Ryzen 7 H 255 (8 cores, 16 threads); a KVM VM with 14 vCPUs (CPU type `host`, not pinned to host cores) and 32 GiB |
| Operating system | Ubuntu 24.04.5 LTS, kernel 6.8.0-151-generic, cgroup v2 (systemd driver) |
| Docker | Docker Engine 29.10.1 (native, no Docker Desktop) |
| Images | built on this machine for amd64 from the same Dockerfiles; every base image has the same digest as in the main reference |

| File | What | Source |
| --- | --- | --- |
| `http-pass-1.json` … `http-pass-5.json` | HTTP of each pass: every backend at 2 vCPUs and at 1 vCPU, fresh containers, nginx ceiling of the load generator; idle memory with its parts from `memory.stat` | measured, unchanged |
| `headroom-pass-1.json` … `headroom-pass-5.json` | the headroom check of each pass: Rust and nginx with k6 on ten vCPUs | measured, unchanged |
| `compute-pass-1.json` … `compute-pass-5.json` | in-process decimal arithmetic, one run per pass (7 samples per workload) | measured, unchanged |
| `http.json`, `headroom.json`, `compute.json` | the median of the passes for every HTTP value (each pass's value under `passes`); every compute run | merged by the runner (`node benchmarks/merge-passes.mjs` repeats it) |
| `environment.json`, `timing.json` | host, Docker, CPU layout, image digests; start and measurement time | written by the runner, unchanged |
| `footprint.json`, `code.json` | image sizes and artifacts, lines of code and dependencies | measured in the same run, unchanged |
| `host-activity.tsv` | every 30 s: CPU of the benchmark's cgroup slice and the Docker daemons, of all other tasks, CPU steal, interrupt time (100 = one core) | measured, unchanged |
| `functional/` | unit tests, contract check, differential test, browser E2E | measured on the same machine with the same images, 11:47–11:51 UTC |
| `provenance.json` | where each kind of value comes from (read by `benchmarks/report.mjs`) | written for publication |
| `findings.md` | the summary of this run that opens [docs/results-amd.md](../../../docs/results-amd.md) | written for publication |
| `run/` | the script that drove the run and its log, the runner's log, the image IDs, the base-image digests resolved at build time, the system before the run, the system timers stopped during it, `sar` CPU statistics of the day | as run, see below |
| `diagnostics/jvm-warmup/` | a separate diagnostic of the JVM warm-up after the run: scripts, every session's data, the JVM logs (gzip), the analysis | after the run, not part of the main data |

**Images and functional checks.** The production images were built on this machine at 11:36–11:47 UTC;
the functional checks ran at 11:47–11:51 UTC with these images, and the five passes used them without a
rebuild: the image IDs in `run/images.txt`, recorded before the first pass, are those of the images the
checks used. In addition, every session checked all 16 request bodies against the oracle and k6 compared
every response under load byte for byte.

**What was edited for publication.** Only private details in four files of `run/`, nothing in the data:
the path of the repository on the machine in `benchmark.log` (`<repository>`) and in `run-study.sh` (the
script as run, named `stage2.sh` there; its `cd` line now reads `$REPOSITORY`), the host name (`<host>`) in `system-before.txt`
and in the header of `sar-cpu.txt`, and Docker's engine ID in `system-before.txt`.

**Not published.** A one-pass test run of the same protocol, made before the main passes to check the
set-up, is not part of the data and not published; neither are the scratch files of the preparation.

**Memory.** The comparisons use the 1-vCPU values, as for the main reference. On this machine the 2-vCPU
values differ from them by at most 2.5 MiB.

Recompute the merged files: `node benchmarks/merge-passes.mjs results/reference/2026-11-29-amd-ryzen-7-h-255`.
Regenerate the tables, charts and the comparison of the two machines: `make report-reference`.
