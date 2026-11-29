# Reference run: Apple M4 Max, 29 November 2026

Raw data of the published study, generated tables in `summary.md`, CSV in `csv/` and charts in `charts/`.
Measured on 28 November 2026, 23:19 UTC to 29 November 2026, 03:42 UTC (4 h 24 min), five independent
passes on a restarted Mac that was not used during the run. The protocol was recorded before the first
pass: [protocol.md](protocol.md).

| File | What | Source |
| --- | --- | --- |
| `http-pass-1.json` … `http-pass-5.json` | HTTP of each pass: every backend at 2 vCPUs and at 1 vCPU, fresh containers, nginx ceiling of the load generator | measured, unchanged |
| `headroom-pass-1.json` … `headroom-pass-5.json` | the headroom check of each pass: Rust and nginx with k6 on ten vCPUs | measured, unchanged |
| `compute-pass-1.json` … `compute-pass-5.json` | in-process decimal arithmetic, one run per pass (7 samples per workload) | measured, unchanged |
| `http.json`, `headroom.json`, `compute.json` | the median of the passes for every HTTP value (each pass's value under `passes`); every compute run | merged with `node benchmarks/merge-passes.mjs` |
| `environment.json`, `timing.json` | host, Docker VM, CPU layout, image digests; start, end and measurement time | derived from `run/` |
| `host-activity.tsv` | CPU use of the host's processes outside Docker, every 30 s (100 = one core), without process names | measured; times converted to UTC |
| `run/` | as run: the orchestrator script and its log (times in UTC), the configurations `extended.json` and `extended-headroom.json`, every runner log and per-call environment and timing, the image IDs | unchanged except the times in the log |
| `diagnostics/` | a check of the memory metric made after the run | after the run |
| `footprint.json`, `code.json`, `build.json`, `functional/` | image sizes, lines of code, dependencies, build times (a single measurement each), unit tests, contract check, differential test, browser E2E | from the run of 28 November 2026 on the same host |

**Provenance of the 28 November data.** Both runs used the same images, built on 28 November and not
rebuilt: every production image had the same size to the byte on both days. After the 28 November run,
only code comments changed in six source files (a sentence about a future database store removed, a count
of backends corrected, long comment lines rewrapped); no code changed, so the published source builds the
same programs. The functional
checks therefore apply to the measured images; in addition, every session of this run checked all 16
request bodies against the oracle and k6 compared every response under load byte for byte.

**Configurations.** The passes were driven by `run/run-extended.sh` with `run/extended.json` and
`run/extended-headroom.json`. Their settings are those of [`benchmarks/config/full.json`](../../../benchmarks/config/full.json),
which runs the same five passes, orders, headroom checks and compute runs in one command:
`make research MODE=full` (about 4.4 hours of measurements).

**Memory.** Compare memory between stacks with the 1-vCPU values; the 2-vCPU values depend on the page
cache ([diagnostics](diagnostics/README.md)).

Recompute the merged files: `node benchmarks/merge-passes.mjs results/reference/2026-11-29-apple-m4-max`.
Regenerate the tables, charts, comparisons and the README summary: `make report-reference`.
