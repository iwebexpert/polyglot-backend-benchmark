# Protocol of the reference run (recorded before the passes)

This is an English translation of the protocol written on 29 November 2026, after a short test run and
before the first pass. The deviations found afterwards are listed at the end; the protocol itself is
unchanged.

## Goal

Measure the eight stacks with a longer warm-up, at 1 and 2 vCPUs, with longer measured phases, with the
load generator's limits and the host's activity recorded, and with the rules for including and processing
the data fixed in advance.

## Environment

Mac Studio, Apple M4 Max (14 cores), Docker Desktop VM with 14 vCPUs and 7.7 GiB. The Mac was restarted,
applications not needed for the run were closed, the displays were off and the computer was not used
during the run. `caffeinate -ims` kept the system awake; no system settings were changed. The production
and benchmark images were the existing ones; their IDs are in [`run/images.txt`](run/images.txt).
Implementations, runtimes and dependencies were not changed.

## Session protocol

Configuration: [`run/extended.json`](run/extended.json) (the settings of the current
`benchmarks/config/full.json`). Every backend runs in a fresh container, first at 2 vCPUs (cpuset 2–3),
then at 1 vCPU (cpuset 2); 1 GiB memory; k6 on vCPUs 4–11.

| Step | Load | Duration |
| --- | --- | --- |
| Cold start and first calculation; all 16 request bodies checked against the oracle; idle memory | – | – |
| Warm-up | mixed, 32 virtual users, closed model | 30 s |
| Warm-up curve `warm_calc_1` … `warm_calc_6` | `POST /api/calculate`, 32 virtual users | 6 × 10 s |
| `calculate_rate2000` (2 vCPUs) / `calculate_rate1000` (1 vCPU) | open model, the same load per vCPU | 30 s |
| `programs_c32` | `GET /api/programs`, 32 virtual users | 15 s |
| `calculate_c32` | `POST /api/calculate`, 32 virtual users | 20 s |

Phases are 0.5 s apart; 90 s of load precede the first measured phase. k6 compares every response byte for
byte with the verified answer.

## One pass

Driven by [`run/run-extended.sh`](run/run-extended.sh), one runner call per step.

1. `main`: the eight backends, each at 2 vCPUs and then 1 vCPU; the nginx ceiling at 2 vCPUs with k6 on
   vCPUs 4–11; the in-process arithmetic (7 samples per workload).
2. `headroom`: a diagnostic of the load generator. Rust and nginx again at 2 vCPUs with k6 on ten vCPUs
   (4–13). Comparing them with the same pass at eight vCPUs shows how much the main result for Rust is
   limited by k6. It is a diagnostic, not a main result: with twelve busy vCPUs on a machine with ten
   performance cores, the scheduling of the VM's vCPUs changes as well.

Backend orders: pass 1 as configured, pass 2 reversed, pass 3 rotated by four, pass 4 that reversed,
pass 5 rotated by two. Four passes are required; a fifth (for an odd number of values per median) starts
only if no more than 4.5 hours have passed since the start. A finished step is skipped on a restart; an
unfinished one is moved aside (kept) and repeated, at most twice.

## Monitoring

- Other containers: before each session the runner waits until they use at most 0.5 of a core (up to
  10 min) and records the value.
- The host outside Docker: every 30 s the CPU use of the Docker processes and of all other processes,
  with the three busiest other processes, in `host-activity.tsv` (published without process names).
- Errors: after each step, one line with wrong answers, dropped requests and the load of other
  containers.

## Validity criteria (conditions only, never the numbers)

- **A session is excluded** after a runner error, any wrong or failed response, or other containers above
  0.5 of a core after waiting.
- **A pass is excluded** if processes outside Docker use more than 100% of one core in 10 or more
  consecutive samples (5 minutes) during its measurements.
- **Flagged, not excluded:**
  - more than 1% dropped requests in the open model: the p99 then shows overload, not latency at the
    fixed rate;
  - throughput at or above 90% of the nginx ceiling of the same pass and endpoint, or k6 at or above 90%
    of its vCPUs: a lower bound;
  - a spread above 5% among windows 4–6 of the warm-up curve (not stabilised), or a measured calculation
    outside ±5% of the median of windows 4–6 (drift after the warm-up).

## Processing

- Per backend and metric: the median of the passes, the lowest and highest pass, and the spread
  (highest − lowest) / median. CPU time per request = backend CPU cores × 10⁶ / requests per second.
- Scaling efficiency: throughput at 2 vCPUs / (2 × throughput at 1 vCPU), per pass, then the median.
- A difference is named only when the ranges of the passes do not overlap: a descriptive rule, not a test
  of statistical significance.
- Cold start separately at 1 and 2 vCPUs, one per session.
- In-process arithmetic: one run per pass, the median of the runs' medians, with the range.

## Earlier data

Earlier runs used a different protocol (20 s of warm-up, shorter phases, no 1-vCPU session) and are not
merged with these passes. Image sizes, lines of code, dependencies, build times and the functional checks
are not measured again: the images and the code did not change, and every session checks the answers
against the oracle and every response under load byte for byte.

## Outcome and deviations

- All five passes ran (the fifth started 3 h 31 min after the start); none was excluded, no step was
  repeated, no response was wrong and no request was dropped in the main measurements.
- Processes outside Docker exceeded one core in at most 6 consecutive samples (3 minutes, in pass 1),
  below the exclusion threshold.
- **Memory (decided after the run).** Idle and under-load memory at 2 vCPUs turned out to depend on
  whether the image's files were already in the page cache, which depends on the order of the run
  ([diagnostics](diagnostics/README.md)). The published comparisons of memory therefore use the 1-vCPU
  values, whose cache state was the same for every backend and pass; the 2-vCPU values are published as
  measured, with this note. The protocol had not anticipated this.
- Times in `run/orchestrator.log` and `host-activity.tsv` were converted from local time to UTC for
  publication; process names were removed from `host-activity.tsv`.
