# Benchmarks

Two modes, one command. Everything runs in Docker: a runner container (Node.js + Docker CLI, no npm
packages) starts the backends, the load generator and the measurement containers as siblings through the
Docker socket. Method and limitations: [docs/methodology.md](../docs/methodology.md). Published numbers:
[docs/results.md](../docs/results.md).

| Command | What it does | Time |
| --- | --- | --- |
| `make benchmark` | quick check (default): builds the images if needed, measures, writes the report | about **65 s** of measurements (+ image builds the first time) |
| `make benchmark MODE=full` | full mode, the main mode for comparing performance: five passes in different orders, every backend at 2 vCPUs and 1 vCPU with 90 s of warm-up and a warm-up curve, latency at a fixed rate, load-generator checks and the in-process arithmetic in every pass | about **4.4 h** of measurements (five passes); resumes with the same `OUT=<dir>` |
| `make research` | `make images` + `make test` (functional checks) + `make benchmark`, each timed on its own | a few minutes + the benchmark |
| `make benchmark-build` | clean build, rebuild and test-suite time of each stack | a few minutes |
| `make report RESULTS=…` | regenerate tables, CSV and charts of a run (default: the latest) | seconds |
| `make compare` | the latest run next to the reference, with ratios to Go | seconds |
| `make report-reference` | regenerate the pages of both published runs (`docs/results.md`, `docs/results-amd.md`), `docs/platforms.md`, `docs/images/`, the 28 pair pages and the README results block | seconds |

Quick mode is a fast check with about a minute of measurements: every backend runs and answers correctly, and the large
differences are visible. It is not for comparing performance. It warms each backend for only 1.5 s,
so the JIT runtimes are measured before they reach full speed: on the reference machine Kotlin and Java
reached about a third and .NET about half of their full-mode throughput on `GET /api/programs` (full
mode's warm-up curve shows that they need 40–70 s under load). Go, Rust, NestJS, PHP and Python are close
to their full-mode numbers. Quick mode is a single pass; full mode reports the median and range of five passes. Full mode
is the main mode for comparing performance and what the published reference uses; `make compare`
puts a run next to it.

Before a run: close other heavy applications and give Docker at least 8 CPUs (12 or more for the full
load-generator capacity, 14 for the headroom check). The runner checks other containers before each
session, waits a little if they use CPU, and records what it saw. It cannot see processes outside Docker:
`make benchmark` and `make research` therefore run it through `host-monitor.sh`, which records every 30 s
in `host-activity.tsv` the CPU use outside the benchmark: on macOS the processes outside Docker Desktop
(and it keeps the Mac awake); on Linux the tasks outside the benchmark's containers (which run in their
own cgroup slice) and the Docker daemons, plus CPU steal and interrupt time (run as root).

`PASSES=1` runs one pass of the full protocol, for example as a check before a long run.
`make -o images benchmark …` measures the images already built without building them again, which also
avoids contacting the registry (Docker Hub limits anonymous requests).

## What is measured

| | Quick | Full |
| --- | --- | --- |
| Correctness | every request variant checked against the exact oracle before load; every response under load compared byte for byte; every in-process checksum compared with the oracle | same |
| HTTP | 2 vCPUs; warm-up 1.5 s; `GET /api/programs` and `POST /api/calculate` with 32 connections, 1.5 s each | five passes, each backend at 2 vCPUs and then 1 vCPU in fresh containers; 30 s of mixed warm-up and six 10 s calculation windows (warm-up curve); calculate at a fixed 2,000 req/s (1,000 at 1 vCPU) for 30 s, `GET` (15 s) and calculate (20 s) at 32 connections; medians and ranges |
| CPU time per request | derived from the same phases | derived from the same phases |
| Cold start | 1 start per backend | 1 per pass and CPU limit (median of 5 each) |
| Memory | idle and under load | same |
| In-process calculations | 200 inputs, 0.15 s warm-up, 3 samples | 1,000 inputs, 2 s warm-up, 7 samples; one run per pass |
| Load-generator check | – | nginx ceiling in every pass; headroom check: Rust and nginx with k6 on vCPUs 4–13 |
| Host activity outside the benchmark | recorded by `make benchmark` | recorded every 30 s (macOS: processes outside Docker; Linux: also CPU steal and interrupts) |
| Image size, lines of code, dependencies | yes | yes |

The exact parameters are in [`config/quick.json`](config/quick.json) and [`config/full.json`](config/full.json).
`--backends go,rust` (for `run.mjs`) measures a subset, for example while working on one backend:
`docker compose --profile bench run --rm -T bench node benchmarks/run.mjs compute --backends rust`.

## Results

```
results/
  reference/<date>-<machine>/   the published runs (main reference and second machine): committed, never overwritten by the runner
  local/<timestamp>-<mode>-<arch>/   your runs: ignored by git
    environment.json            host, Docker VM, CPU layout, image digests
    timing.json                 image build, functional checks and measurement time
    functional/                 unit-test logs, contract check, differential tests, E2E (make research)
    http-pass-<n>.json headroom-pass-<n>.json compute-pass-<n>.json    each pass (full mode)
    http.json headroom.json compute.json    merged: medians, every pass under `passes`
    footprint.json code.json build.json     raw data
    host-activity.tsv           CPU use outside the benchmark (macOS: outside Docker; Linux: also steal and interrupts)
    summary.md  csv/  charts/   generated by report.mjs
```

The runner never replaces a file of a published reference run; it can only add missing suites to it.
To publish a new reference: `make research MODE=full OUT=results/reference/<date>-<machine>`, optionally
`make benchmark-build OUT=<same dir>`, add the directory to `REFERENCES` in `report.mjs` (the main
reference fills `docs/results.md`, the README table and the pair pages; another machine gets its own page
and a table on every pair page), then `make report-reference`. A diagnostic made after a run goes into
the run's `diagnostics/` with its scripts and data, for example the
[JVM warm-up diagnostic](../results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/README.md).

## Layout

```
benchmarks/
  run.mjs            entry point: suites, mode, passes, output directory, CPU layout, timing
  merge-passes.mjs   recomputes the merged files of a run from its passes
  report.mjs         results → summary.md, csv/, charts/ (and docs/ + README with --publish); REFERENCES
  platforms.mjs      the two published runs side by side → the generated blocks of docs/platforms.md
  warmup.mjs         warm-up curves of both runs and the JVM diagnostic → the generated blocks of docs/warm-up.md
  compare.mjs        a run next to the reference
  config/            quick.json, full.json
  k6/load.js         the k6 script: phases as scenarios, byte-exact response check
  suites/            http (incl. cold start and memory), compute, footprint, dx (code, build), env
  lib/               Docker API, quiet-machine check, inputs, statistics, SVG charts
  images/            helper image (cloc)
  host-info.sh       host CPU, memory and OS for the metadata (no host or user names)
  host-monitor.sh    CPU use outside the benchmark during a run (macOS: and no sleep; Linux: cgroup slice, steal)
  Dockerfile         the runner image
```

## The in-process harness protocol

Each backend has a harness that calls its own domain code: `backend-go/cmd/bench`,
`backend-nest/bench/compute.ts`, `backend-dotnet/bench/MortgageLab.Bench`, `backend-kotlin/src/bench`,
`backend-rust/src/bin/bench.rs`, `backend-java/src/bench`, `backend-php/bench/bench.php`,
`backend-python/bench/compute.py`. They
are built from the `bench` stage of each Dockerfile, on the same base image as production. Input on stdin:

```
config <warmupSeconds> <samples> <minSampleMs> <threads>
annuity <principal> <annualRatePercent> <months>
application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
```

Output on stdout, one JSON document with, per workload (`annuity_single`, `annuity_batch`,
`offers_batch`, `offers_parallel`), nanoseconds per operation for each sample, allocated bytes per
operation where the runtime can tell, and a checksum of all results, which the runner compares with the
oracle. To try one by hand: `docker run --rm -i mortgage-lab/go-bench:local < input.txt` after `make images`.
