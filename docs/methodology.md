# Methodology: how the eight backend stacks were benchmarked

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Methodology

How the eight backends are measured, why the setup looks the way it does, and what the numbers do not
show. Results: [results.md](results.md). Commands: [benchmarks/README.md](../benchmarks/README.md).

Mortgage Lab is a controlled experimental application: three endpoints, an in-memory store, no
database, no authentication, no TLS. It isolates the cost of the HTTP stack, JSON, validation and decimal
arithmetic. It is not a production mortgage platform, and the results do not predict the performance of a
real service, where a database, the network and business logic usually dominate.

The goal of the benchmark is to show **large, robust differences** between the stacks on ordinary
hardware, not to rank them to the last percent. Full mode therefore reports every HTTP value as the median
of five independent passes with the range of the passes, and names a difference only where the ranges do
not overlap. Quick mode (about a minute) is a single short pass that checks that everything works.

The full protocol ran on two machines with the same Dockerfiles, base images and checks: an Apple M4 Max (the main
reference) and an AMD Ryzen 7 H 255 under Linux ([second machine](#a-second-machine);
[the two compared](platforms.md)).

## What is compared

- **Production builds** of all eight backends, from the `prod` stage of each `Dockerfile`. Native runs are
  never mixed with Docker runs.
- **Versions.** Stable releases as of 28 November 2026, pinned exactly, with a rule that a release must be at
  least two weeks old (and, for a newer major version, supported by the stack's dependencies); where that
  rule kept an older release, the backend's README says so (for example Spring Boot 4.1.2, Symfony 8.1.11,
  Python 3.14).
- **Runtime defaults.** No runtime was tuned. Under the same container limits the defaults are:

| Backend | Runtime | Threads for application code | Garbage collector, HTTP image | Garbage collector, compute harness |
| --- | --- | --- | --- | --- |
| Go | Go 1.27.4, static binary | `GOMAXPROCS` = vCPUs of the cpuset | concurrent mark-and-sweep | same |
| NestJS | Node.js 24.22 (`NODE_ENV=production`) | one JavaScript thread (one process) | V8 generational | same |
| .NET | .NET 10.0.15 (ASP.NET Core) | thread pool sized by vCPUs | Server GC on 2 vCPUs (the ASP.NET Core default), Workstation on 1 | Workstation GC (console default) |
| Kotlin | Temurin JRE 25.0.5, Spring Boot executable jar | Tomcat pool (200 platform threads) | Serial GC: with a 1 GiB limit the JVM's ergonomics do not pick G1 | Serial GC (same limit) |
| Rust | Rust 1.100 release build, glibc | Tokio, one worker thread per vCPU | none (ownership; glibc `malloc`) | none |
| Java | Temurin JRE 25.0.5, Spring Boot executable jar | Tomcat pool (200 platform threads) | Serial GC, as Kotlin | Serial GC |
| PHP | PHP 8.5.12 (ZTS) in FrankenPHP 1.13.5, worker mode (`APP_ENV=prod`, OPcache on, JIT off) | FrankenPHP's default: 2 PHP worker threads per vCPU, each with its own copy of the application | reference counting + cycle collector | same (OPcache on, JIT off) |
| Python | CPython 3.14.10, `fastapi run` (Uvicorn with uvloop and httptools) | one Python thread at a time: one process, one event loop, the GIL | reference counting + cyclic collector | same |

  These defaults are part of what is compared. They are also where a tuned deployment would differ:
  Node.js in cluster mode or one container per core, Python with several Uvicorn workers or one
  container per core, the JVM with G1 and a larger heap or virtual threads, other .NET GC settings, a
  different FrankenPHP thread count. Tuning is out of scope.

- **The same work.** No backend is configured to write a log line per request. Three defaults were
  changed for that: the Go development server logs every request (chi's logger), so the Go production
  image runs with `-access-log=false`; the Symfony Docker template's Caddyfile writes an access log, so the
  PHP image leaves its `log` directive out; Uvicorn logs every request, so the Python image turns its access
  log off as `--no-access-log` would (`fastapi run` has no such option; the image removes the access
  logger's handlers when the application module is imported, which was not checked against the container's
  output during a run). No other code was changed for the benchmarks. The implementations are not equally
  economical in everything else; the differences found by reading the code are listed under
  [known differences between the implementations](#known-differences-between-the-implementations).

## Known differences between the implementations

The functional checks show the same answers on every tested input, and the code was reviewed for
shortcuts: no backend caches responses or programs, precomputes results, compresses responses or runs in a
debug mode. A review of the code after the runs found the following differences. None was changed, because
the measured implementations are published as measured; each is labelled by how it is known.

- **Extra work in hand-written validators** (confirmed by reading the code). The validators that produce
  the common error format before model binding repeat work on every request. .NET's parses the body into a
  `JsonDocument`, reads each property's validation attributes by reflection, deserializes the whole body
  once more only to test for `IValidatableObject` (which the request types do not implement), and then
  ASP.NET Core binds the body by parsing it again. Kotlin's and Java's parse the body into a tree, convert
  each field and the whole object for Bean Validation, and then Spring parses the bytes again; Java also
  reads the record's components by reflection per request. This costs these three stacks some CPU time per
  request that a more economical validator would not; how much was not profiled.
- **Connection reuse** (confirmed by reading the configuration, not observed). Spring Boot's embedded Tomcat
  closes a keep-alive connection after 100 requests by default, and the JVM backends keep that default, so
  k6 opens a new connection every 100 requests against Java and Kotlin; the other servers allow unlimited
  requests per connection, and the nginx ceiling was configured that way explicitly.
- **Response headers** (confirmed by reading the code). NestJS runs on Express with its defaults, which add
  an `ETag` (a hash of each body) and `X-Powered-By` to every response; k6 never sends `If-None-Match`, so
  no response is shortened.
- **Arithmetic of different precision** (documented). The four arbitrary-precision types compute
  `(1 + r)^n` exactly, decimal.js and Python's `decimal` at 60 digits, .NET's and Rust's types at 28–29;
  the calculation throughput therefore compares framework, runtime and decimal design together
  ([decimal arithmetic](financial-arithmetic.md#why-the-speed-differs-so-much)).
- **Rounding near a half cent** (a model, not run against the backends). A model of `System.Decimal` that
  follows .NET's code step by step gave a different cent from the policy for some loans of about
  $10,000,000,000 and more whose exact payment lies within about 10⁻¹⁷ of a cent of a half cent; such
  inputs were constructed for the purpose, and random inputs essentially never produce them. `rust_decimal`
  has the same design. The equality of the eight results is therefore shown for the tested inputs only
  ([details](functional-testing.md#differences-on-inputs-the-tests-do-not-send)).
- **Edge cases of validation** (found by reading the code; not run). .NET accepts the property type as a
  number (`0`, `1`) or in other letter case, where the others answer 422; .NET probably answers 500 to a
  money string that ends with a line break (its pattern allows the break, its number parser does not);
  NestJS accepts `"termYears": 30.0`. The differential test does not send such inputs
  ([functional checks](functional-testing.md#allowed-differences)).
- **Limits of the checks under load.** Every response is compared byte for byte with the verified answer,
  but there are 16 different request bodies, so a cache keyed by the body would pass (the code review found
  none); the warm-up phase's comparisons are not kept in the results; and a wrong response is counted and
  reported, not acted on automatically: excluding such a session is a rule of the protocol, applied by
  hand. No wrong or failed response occurred in either run.

## Two modes

| | Quick (default) | Full |
| --- | --- | --- |
| Purpose | a fast check: every backend runs and answers correctly, the large differences are visible | the main mode for comparing performance; the published reference |
| Measurement time | about 65 s (about 8 s per backend) | about 4.4 h: five passes of about 53 min |
| CPU limits | 2 vCPUs | 2 vCPUs and 1 vCPU, each in a fresh container |
| HTTP warm-up | 1.5 s | 30 s of mixed load, then six 10 s windows of calculations (a warm-up curve): 90 s before the first measured phase |
| HTTP phases | `GET /api/programs` and `POST /api/calculate`, 32 connections, 1.5 s each | calculation at a fixed 2,000 req/s (2 vCPUs) or 1,000 req/s (1 vCPU) for 30 s; `GET` (15 s) and calculation (20 s) at 32 connections; five passes in different orders, medians and ranges |
| Cold starts | 1 | 10: one per pass and CPU limit |
| In-process calculations | 200 inputs, 0.15 s warm-up, 3 samples of ≥ 20 ms | 1,000 inputs, 2 s warm-up, 7 samples of ≥ 100 ms, one run per pass |
| Load-generator check | – | nginx ceiling in every pass, plus a headroom check with k6 on more vCPUs |
| Host activity | – | CPU use outside the benchmark every 30 s (macOS: processes outside Docker; Linux: tasks outside the benchmark's cgroup, CPU steal, interrupts) |

Image builds and functional checks are separate steps (`make images`, `make test`) and are timed
separately by `make research`; they are not part of the measurement time. A full run that stops between
passes resumes when the same command is run again with the same `OUT=<dir>`: finished passes are kept.

**Quick mode underestimates JIT runtimes.** After 1.5 s of load the JVM and .NET have not finished
compiling the hot code. The warm-up curve of full mode shows how long they need: on the main reference
machine the JVM backends reached their final throughput after about 40–50 s of load at 2 vCPUs and
60–70 s at 1 vCPU, .NET after about 40 s at 1 vCPU; on the second machine the JVM needed longer
([warm-up](#warm-up)). In quick mode the JVM backends typically reach about a third and
.NET about half of their full-mode throughput, and the order between .NET and Go can flip. Go and Rust
(compiled ahead of time), NestJS, PHP and Python are close to their full-mode numbers. Use quick mode to
check that everything works; use the full-mode reference to compare performance.

## Environment

The reference run used an Apple M4 Max (14 cores: 10 performance, 4 efficiency) with 36 GB of memory,
Docker Desktop with a Linux VM of 14 vCPUs and 7.7 GiB. Everything ran inside that VM; exact versions and
image digests are in `environment.json` of each run. The second machine is described
[below](#a-second-machine).

**CPU pinning** (`--cpuset-cpus`) with 12 or more vCPUs:

| Role | vCPUs |
| --- | --- |
| Backend under test | 2–3; the 1-vCPU session uses 2 |
| Load generator (k6) | 4–11 (4–13 in the headroom check) |
| In-process benchmark (never during HTTP load) | 4–7 |
| VM, Docker, the runner | 0–1, unpinned |

With 8–11 vCPUs k6 gets 4 vCPUs (4–7), which can limit the fastest scenarios; below 8 the runner warns
that results are not comparable. vCPUs 0–1 are deliberately not used: in a pilot, the same Go image pinned
to vCPUs 0–1 served about half the requests per second it served on any other pair, because those vCPUs
carry the VM's interrupt and housekeeping work. Pinning a set of CPUs rather than a CPU quota (`--cpus`)
also avoids the throttling artefacts of quotas.

**Memory:** 1 GiB per backend container, no swap.

**One thing at a time.** Backends are measured one after another, never together, each in a fresh
container.

**A quiet machine.** Before each session (and each in-process run) the runner measures the CPU use of
all containers that are not part of the benchmark over half a second; above half a core it waits (up to
1 minute in quick mode, 10 in full), then measures anyway and records the load. In the reference run the
other containers never used more than 0.13 of a core at these checks, so the runner never waited (the
values are in the raw data, `foreignCpuCores`).

**The host outside Docker.** The runner cannot see the host's own processes. `make research` and
`make benchmark` therefore run it through [`benchmarks/host-monitor.sh`](../benchmarks/host-monitor.sh),
which records every 30 s the CPU use outside the benchmark (`host-activity.tsv`, 100 = one core). On
macOS that is all processes outside Docker Desktop, and the Mac is kept awake with `caffeinate`; on Linux
the benchmark's containers run in their own cgroup slice, and the file has the tasks outside that slice
and the Docker daemons, the CPU steal time and the interrupt time. The reference run was
made on a restarted Mac with other applications closed and the displays off, not used during the run.
Processes outside Docker used a median of 5% of one core; short peaks of up to 3.7 cores came from macOS
background services after the restart, and the longest period above one core lasted 3 minutes (six
samples, in pass 1). The rule fixed before the run, to exclude a pass with more than 5 minutes above one
core, excluded none.

## A second machine

The full protocol also ran on an **AMD Ryzen 7 H 255** (x86-64, 8 cores with 2 hardware threads each) in
a KVM virtual machine on Proxmox VE: 14 vCPUs of CPU type `host`, not pinned to host cores, 32 GiB;
Ubuntu 24.04.5 LTS, kernel 6.8.0, cgroup v2, Docker Engine 29.10.1 without Docker Desktop. The images were
built there for amd64 from the same Dockerfiles, and all 17 base images have the same digests as on the
main machine; the functional checks gave the same results. Pinning inside the VM, phases, passes, orders
and rules were those of the main reference ([protocol](../results/reference/2026-11-29-amd-ryzen-7-h-255/protocol.md),
[results](results-amd.md), [the two machines compared](platforms.md)).

What differs between the two set-ups, beyond the processor:

- **A vCPU is not the same thing.** The M4 Max has no simultaneous multithreading, so a vCPU of Docker
  Desktop's VM runs on a whole core (performance or efficiency, as macOS schedules it). On the AMD machine
  a vCPU is one of 16 hardware threads, not pinned to a core, and the VM sees 14 single-thread cores: two
  busy vCPUs, for example the backend's and the load generator's, can share a physical core. This affects
  the fastest stacks most, whose load generator keeps 4–7.5 vCPUs busy, and it makes the headroom check
  (more vCPUs for k6) add contention for cores as well.
- **The host monitor sees more on Linux.** The benchmark's containers run in their own cgroup slice
  (`--cgroup-parent`, the same limits), so the monitor separates them from every other task and records
  CPU steal and interrupt time; system timers that start background jobs were stopped for the run.
- **Different virtualisation, kernel and mitigations.** Apple's hypervisor with Docker Desktop's LinuxKit
  kernel 7.0 against KVM with Ubuntu's kernel 6.8, which on this processor runs with mitigations for CPU
  vulnerabilities (Safe RET, CPU buffer clearing). Frequency was controlled on neither machine.
- **vCPUs 0–1** are left unused on both machines, for the same layout, although the reason given above
  (Docker Desktop's interrupt load) was measured only on the Mac.

## HTTP

Tool: [k6](https://k6.io) 2.4.0 (Grafana Labs, AGPL-3.0, run as an external tool) in its official image,
talking to the backend over a Docker network inside the VM (no port forwarding to the host).

One session per backend and CPU limit (full mode: first 2 vCPUs, then 1 vCPU, each in a fresh container):

1. `docker run` → poll `GET /api/programs` every 5 ms → **cold start**; then the **first calculation**.
2. **Correctness gate:** `GET /api/programs` is compared with the known initial terms, and 16 different
   valid applications (fixed seed) are sent to `POST /api/calculate`; every offer is compared with the
   independent oracle ([financial-arithmetic.md](financial-arithmetic.md)). Any mismatch stops the run.
3. **Idle memory**, read once.
4. **One k6 run** with the warm-up, the warm-up curve and the measured phases one after another (k6
   scenarios, 0.5 s apart): 30 s of mixed load, six 10 s windows of calculations, the calculation at a
   fixed rate (30 s), `GET` (15 s) and the calculation (20 s) at 32 connections. Every response is
   compared byte for byte with the verified answer for that request: a wrong status or a single
   different byte counts as a bad response, and the report shows the count for every phase.

**Closed and open model.** In the closed model each of N connections sends its next request as soon as
the answer arrives: it measures maximum throughput, but its latencies hide queueing (coordinated
omission). The open model (full mode) sends 2,000 requests per second at 2 vCPUs and 1,000 at 1 vCPU (the same
load per vCPU) whatever the response time, a rate below every backend's capacity, so it compares latency
at the same moderate load.

**Dropped requests and tail latency in the open model.** At a fixed rate k6 starts each request on
schedule; when no virtual user is free in time, the request is dropped and counted. No request was dropped
in the main measurements of the reference run. The p99 of every pass lay between 0.36 and 1.14 ms at
2 vCPUs and between 0.33 and 0.98 ms at 1 vCPU; the maximum latency of a phase was 3.5–15 ms (median of
the passes). The ranges of most pairs overlap, and latencies this low at a moderate load say little about
a real service, so the study does not rank them; PHP had the highest p99 at 2 vCPUs in every pass
(1.03–1.14 ms).

**Is the load generator the bottleneck?** k6's own CPU use is recorded for every phase. In full mode the
same phases run against nginx returning the same bytes (no access log, unlimited keep-alive) on the
backend's vCPUs: the highest rate k6 can drive, measured in every pass. A backend at 90% or more of the
ceiling of the same pass is marked † in the results: its value shows the load generator's limit as much as
its own and is a lower bound. In the reference run this applied to one value, **Rust's `GET` at 2 vCPUs**
(96% of the ceiling, which k6 reached with about 7.5 of its 8 vCPUs busy). Rust's calculation reached 77% of the ceiling, every
other value less than 80%.

A **headroom check** in every pass measured Rust and nginx again with k6 on ten vCPUs (4–13) instead of
eight. It did not raise the ceiling (`GET` 252,078 against 245,458 req/s; calculation 217,844 against
237,889), and Rust served fewer requests than in the main measurement (`GET` 222,573 against 243,862).
More k6 vCPUs therefore did not remove the limit on this machine. Why the numbers fell was not
investigated; one possibility is that with twelve busy vCPUs on ten performance cores macOS schedules
some vCPU threads on efficiency cores. Rust's throughput at 1 vCPU (42% of the ceiling for the
calculation, 65% for `GET`) is not limited by the load generator. On the second machine the same value
was marked (Rust's `GET` at 2 vCPUs, 92% of a ceiling of 154,000 requests per second). Its headroom check
did not raise the `GET` ceiling, raised the calculation ceiling by 3–6% in every pass, and again made Rust
slower ([load generator on the two machines](platforms.md#the-load-generator)). nginx's own CPU use is not
recorded, so the ceiling is that of k6 and nginx together; that k6 is the limiting part rests on k6 being
busy on 94–96% of its vCPUs in those phases.

### 1 and 2 vCPUs

Full mode measures every backend at 2 vCPUs and at 1 vCPU. **Scaling efficiency** is the throughput at
2 vCPUs divided by twice the throughput at 1 vCPU, computed for each pass: 1.00 would be linear, 0.50
means the second vCPU added nothing. It describes each stack in its measured configuration:

- **NestJS and FastAPI scaled by 0.50**, because in their default configuration one process serves all
  requests (`node dist/main.js`; `fastapi run` with one Uvicorn worker). One Node.js process runs
  JavaScript on one thread, and one CPython process runs Python code on one core at a time. This is a
  property of the configuration measured here, not a limit of Node.js or Python: cluster mode, several
  Uvicorn workers or one container per core would use more cores. Their throughput and CPU time per
  request were the same at 1 and 2 vCPUs.
- The other six can use every vCPU of the container (Go's scheduler, the .NET and JVM thread pools, Tokio,
  FrankenPHP's threads) and scaled by 0.79–0.94 for the calculation and 0.67–0.83 for `GET`. In the `GET`
  phase at 2 vCPUs several of them did not keep both vCPUs busy (PHP 1.57, Java 1.70, Go 1.73 cores on the
  main machine), so their `GET` scaling also reflects how much of the second vCPU they used.

**CPU time per request** is derived: the backend's CPU time during a phase divided by the requests it
served. It does not reward using more cores, but it is not independent of them: for most stacks it was
higher at 2 vCPUs than at 1 vCPU (Go 47.7 against 40.8 µs per calculation), so it is reported for both.
It counts the CPU time inside the backend's container only.

### Warm-up

Before the measured phases every session ran 30 s of mixed load and six 10 s windows of calculations
(90 s of load); the measured calculation phase starts about 140 s after the load began. The windows form
a **warm-up curve**: each window's throughput as a share of the measured phase, per pass. The criteria
were fixed before the run: a spread above 5% among windows 4–6 means the runtime had not settled, and a
measured phase more than 5% away from the median of windows 4–6 means it drifted afterwards. Neither
excludes data; both are reported in [results.md](results.md#warm-up).

- **The JVM** reached 93–95% of its final calculation throughput in the first window (after 30 s of load)
  and 99–101% from the second or third at 2 vCPUs. At 1 vCPU Java and Kotlin stayed at 89–92% for three
  windows and reached 98–100% only after 60–70 s of load, in the window in which their heap grew or the
  one after (the container's memory rose by 62–88 MiB; see *What the JVM's step is* below). .NET was at
  100% from the first window at 2 vCPUs and at 83% in the first window at 1 vCPU, then 97–98%. Go, Rust,
  NestJS, PHP and Python were at 99–104% in every window (median of the passes).
- **Settled:** windows 4–6 varied by at most 3% in every session except two PHP sessions at 2 vCPUs. In
  those, single 10 s windows fell to about 5,000–5,500 req/s from about 6,000 (by up to 17%); PHP's
  1-vCPU sessions showed no such dips. The cause was not investigated.
- **Drift:** the measured phase stayed within ±5% of windows 4–6 except in two PHP sessions at 2 vCPUs
  (lower by 5–6%) and one Kotlin session at 2 vCPUs (−5.5%, pass 4). In that pass Kotlin's `GET` throughput at
  2 vCPUs was also its lowest (75,867 against 92,581–96,828 req/s in the other passes). The cause was not
  investigated.

On the main machine 90 s of load was enough for every stack to finish warming up at both CPU limits: no
measured phase was more than 2.3% above its last windows, so the flags above mark dips and declines after
the warm-up, not a warm-up still in progress. A shorter warm-up would understate the JVM backends, above all
at 1 vCPU. The curves of all eight stacks on both machines, as charts, are on a page of their own:
[Warm-up](warm-up.md).

**On the second machine** the JVM took longer, and at 1 vCPU it had not reached its plateau after 90 s:
its windows were level (a spread of 1–2%), but Kotlin's measured phase was 7–11% above windows 4–6 in
every pass (drift flags) and Java's 1.5–2.9% above. At 2 vCPUs Java and Kotlin reached their plateau in
windows 3–4, and Kotlin's measured phase fell 6–12% below its last windows in three passes. Neither
criterion detects every case: a level set of windows can still precede a step, and Java's measured phase
at 1 vCPU, mostly before its step (below), stayed within the ±5% drift limit. .NET's single windows at 2 vCPUs dropped by 5–17% in three passes
([the two machines compared](platforms.md#warm-up-and-the-jvm)).

**What the JVM's step is.** A diagnostic after the AMD run (Java and Kotlin, 240 s of warm-up, 12 sessions
with GC and JIT logs and 12 control sessions without) looked at the step. *Measured:* in each logged session
the step came right after the JVM's first full garbage collection under load; in each control session it
came right after the container's memory rose by 61–68 MiB at the same point. Until that collection the
Serial collector's young generation keeps its start-up size of 10–12 MiB and collects 110–226 times per
second of load; the collection enlarges it to 77 MiB, after which it collects 18–35 times a second. It
comes after about the same number of calculations at both CPU limits (0.77–0.86 million requests in the
diagnostic), so it comes later where the throughput is lower; in the main passes of both machines the
container's memory rose by 62–88 MiB in the window of the step or the one before it, and on AMD at 1 vCPU
only in the measured calculation phase. GC pause time accounts for 45–73% of the gain in a session; no
burst of JIT compilations coincided with it. *Interpretation:* the step is most likely the effect of the
less frequent collection after the enlargement; it was not tested by fixing the young generation's size,
and the same collection also grew and compacted the heap. *Consequence:* the measured values of the JVM
backends describe the JVM after that collection on the main machine and at 2 vCPUs on the second. On the
second machine at 1 vCPU the fixed-rate phase and the `GET` phase came before it and the calculation phase
while it happened (early in Kotlin's, late in Java's): the diagnostic sessions, after it, measured `GET`
7–9% and Java's calculation about 7% higher. A warm-up of a fixed time does not bring the JVM to the same
state on every machine; a warm-up of a fixed number of calculations, or a check of the heap before
measuring, would
([diagnostic](../results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/README.md)).

## Resources

Read from the Docker Engine API for the backend and the k6 containers:

- **CPU:** the cgroup's cumulative CPU time, sampled every second and interpolated to the start and end of
  each phase; reported in cores (2.0 = both vCPUs busy).
- **Memory:** see below.

### Memory

The metric is what `docker stats` shows on cgroup v2: the container's `memory.current` (anonymous memory,
page cache including shared memory, and kernel memory charged to the cgroup) minus `inactive_file` from
its `memory.stat`; active file cache stays in. Idle: one reading after start-up and the correctness gate; under load: the highest
one-second sample during the measured phases (after the warm-up). One-second sampling can miss short
spikes.

The cgroup usage includes **file-backed pages** (the image's binaries, libraries, jars), which Linux charges
to the container that first reads them into the page cache. In the reference run each 1-vCPU session ran
right after the same image's 2-vCPU session, so its files were already cached and not charged to it; the
2-vCPU session sometimes had to read them, depending on what earlier sessions had evicted. Its idle memory
was then much higher (.NET 91–92 against 22–23 MiB, PHP 163–167 against 64–67 MiB, Python 112–116 against
65–66 MiB in every pass), and it varied between passes for other stacks (Java 134–234 MiB). A check after
the run reproduced the low values at 2 vCPUs once the files were cached
([diagnostic](../results/reference/2026-11-29-apple-m4-max/diagnostics/README.md)); the anonymous and
file-backed parts were not recorded during the passes, so the cause is the most likely explanation, not a
proven one.

**Memory is therefore compared at 1 vCPU**, where the cache state was the same for every backend and
pass; the 2-vCPU values are published as measured. This choice was made after the run, because of this
finding, and is recorded in the [protocol](../results/reference/2026-11-29-apple-m4-max/protocol.md). The
2-vCPU cold starts of NestJS, .NET, PHP and Python were slower than at 1 vCPU, which fits the same cause
(reading the files from disk) but was not tested. The runner now also records the anonymous and
file-backed parts of idle memory.

On the [second machine](#a-second-machine), where those parts were recorded, the 2-vCPU and 1-vCPU idle
values differed by at most 2.5 MiB, and no session had cached files in its metric (`active_file` 0,
`inactive_file` at most 0.2 MiB). The `file` counter of .NET (10.4 MiB) and PHP (21.6 MiB) was shared
memory (`shmem`), which stays in the metric because shared memory sits on the anonymous LRU lists, not on
the file lists that `inactive_file` counts ([memory on the two machines](platforms.md#memory)). This
supports, for that machine, the explanation given above; it does not prove it for the main reference.

Why Java and Kotlin use about 250–270 MiB more under load than idle (1 vCPU, both machines), from the GC logs
of the JVM diagnostic:
[Warm-up](warm-up.md#why-java-and-kotlin-use-more-memory-under-load).

## In-process calculations

Each backend has a harness that calls its own domain code, without HTTP or framework, in an image with
the same base as production. All eight follow one protocol: read the workload (annuity inputs and loan
applications from a fixed seed, identical for every backend), warm up, double the repetitions until one
sample is long enough, take the samples, keep results in a sink so no compiler can drop the work, and
print a checksum of all results that the runner compares with the oracle. Allocated bytes per operation
are recorded where the runtime has a per-thread counter (Go, .NET, JVM) and, for Rust, by a counting
allocator in the harness (active during the timed samples, so it adds a small cost to Rust's workloads that
allocate); PHP and CPython have no cumulative allocation counter, and Node.js none per
thread, so those three report none.

Workloads: one payment ($400,000 at 6.5% for 30 years); a batch of varied payments; offers for loan
applications against three programs; the same offers on 4 threads at once, reported as wall-clock time
divided by the total work. Where threads cannot run Python or PHP code in parallel, the harness uses the
runtime's standard alternative: Node.js 4 `worker_threads`, PHP 4 forked processes (`pcntl_fork`),
Python a pool of 4 processes started before timing (`ProcessPoolExecutor`).

This is a uniform custom harness, not JMH, BenchmarkDotNet or Criterion: the same protocol in eight languages with no
extra dependencies, without their safeguards (forked JVMs, outlier detection). The results compare
**decimal types and runtimes**, not languages ([financial-arithmetic.md](financial-arithmetic.md#why-the-speed-differs-so-much)).

## Footprint, code and builds

- **Image size:** `docker image inspect` (uncompressed). **Artifact:** the files the image runs, summed
  from a `docker cp` archive.
- **Lines of code:** cloc (Alpine package), non-blank non-comment lines, assigned to layers by path.
- **Dependencies:** direct production dependencies from the manifests; with `make benchmark-build`, also
  the third-party packages that actually ship (Go modules in the binary, npm production tree, NuGet
  packages of the API, jars in the Spring Boot jar, crates in the binary's dependency tree). Platforms (Go standard library, Node.js, .NET shared
  framework, JDK) are not counted, which favours Go and .NET.
- **Build and test times** (`make benchmark-build`): a fresh SDK container, dependencies already
  downloaded, no build daemon running; clean build, rebuild after appending a comment line to one domain
  file (a comment-only change, which some build caches can largely skip: Go's rebuild took 0.04 s, so the
  rebuild times show each tool's behaviour on that edit, not the cost of a real code change), the
  test suite. The source is copied into the container; nothing on the host changes.

## Statistics

Full mode runs **five independent passes** (`"passes": 5` in
[`config/full.json`](../benchmarks/config/full.json)). Every pass measures all eight backends in fresh
containers in a different order (as configured, reversed, rotated by half, that reversed, rotated by a
quarter), so no backend always runs first or last; it also measures the load generator's ceiling, the
headroom check and the in-process arithmetic. Each pass is kept as raw JSON, and the runner merges them
([`benchmarks/merge-passes.mjs`](../benchmarks/merge-passes.mjs) repeats the merge). Every published HTTP
value is the **median of the five passes**; `docs/results.md` shows the range (lowest and highest pass)
and the spread, (highest − lowest) / median.

The study names a difference between two stacks only when their ranges do not overlap. It is a
descriptive rule, and what it supports should be read with care:

- If the passes were independent and identically distributed, the range of five values would cover the
  median with about 94% probability (1 − 2 × 0.5⁵), and two sets of five values without overlap would
  correspond to a two-sided exact rank test (Mann–Whitney) with p ≈ 0.008.
- The passes are not fully independent: they share one machine, one day and a fixed session order within
  each pass. The rule is applied to many pairs and measurements at once without a correction for multiple
  comparisons. A difference smaller than the spread can stay unnamed.
- It describes repeatability on one machine, not transfer: on the second machine the ratios between
  stacks moved by up to 41%, far more than the spread of the passes on either machine
  ([two machines](platforms.md#is-the-ranking-reproduced)).

At 1 vCPU the throughput varied between passes by 1–4% for every stack on the main machine. At 2 vCPUs the
calculation varied by 0–7% (Rust 10%, near the load generator's limit), and `GET` by 1–7% except Java
(24%, two lower passes) and Kotlin (22%, one); the cause was not investigated. At 2 vCPUs the ranges of
Java and Kotlin overlap; at 1 vCPU they do not.

**Validity rules fixed before the run** ([protocol](../results/reference/2026-11-29-apple-m4-max/protocol.md)):
a session is excluded after a runner error, a wrong or failed response, or other containers using more
than half a core; a pass is excluded if processes outside Docker use more than one core for more than
5 minutes. Nothing was excluded. Values near the load generator's ceiling, more than 1% dropped requests
and unsettled warm-up curves are flagged, not removed.

**Which values come from where.** HTTP throughput, latency, CPU time, memory, cold start, the load
generator checks and the in-process arithmetic (one run per pass, seven samples per workload): the five
passes. Image sizes, lines of code, dependencies, build times (a single measurement each) and the
functional checks: a run on 28 November 2026 on the same host with the same implementations and images
(every image had the same size to the byte on both days). See the
[reference run's README](../results/reference/2026-11-29-apple-m4-max/README.md). On the second machine
every value except the functional checks comes from its five passes; the functional checks ran on the
same machine and images shortly before; build times were not measured there
([its README](../results/reference/2026-11-29-amd-ryzen-7-h-255/README.md)).

**Two machines.** Each machine's values are the median and range of its own five passes. The machines are
compared through ratios (one machine's median over the other's) and through the order of the stacks
(Spearman's rank correlation, and whether the same neighbours overlap); their passes are never pooled into
one sample, and no difference between the machines is called significant. With eight stacks spread over
a factor of 24–31, an unchanged order is the expected outcome unless the machines differ a lot, so the
rank correlation is a weak test; the ratios are the more sensitive comparison.

## What is automated and what is not

| Category | What | How |
| --- | --- | --- |
| **Fully automated, reproducible** | Functional equivalence (unit/API tests, contract check, differential test with the exact oracle, browser E2E); HTTP throughput and latency; CPU and memory; cold start; in-process calculations; image and artifact size; lines of code; dependencies; build and test times | `make research`, `make benchmark-build`; raw JSON, CSV, Markdown and charts generated from the data |
| **Partly automated, needs a manual setup** | Hot-reload latency (edit a file, poll the API until the change is visible), because the eight development setups differ in kind; licences of non-npm dependencies | measured once, numbers and procedure in [language-comparison.md](language-comparison.md#developer-experience) and [licenses.md](licenses.md) |
| **Expert assessment** | Readability, type-system strength, API-layer ergonomics, maintenance outlook, fit for AI coding agents | written assessment in [language-comparison.md](language-comparison.md), marked as opinion, with the code it is based on |

## Limitations

- **Two machines, each in a VM.** Docker Desktop on macOS runs a Linux VM whose vCPUs are host threads
  scheduled by macOS across performance and efficiency cores; the second machine's KVM VM has vCPUs on
  hardware threads that share physical cores. Pinning inside a VM cannot pin those threads, and a host with
  isolated cores would give tighter numbers. The second machine served 47–67% of the main machine's
  requests per second; the order of the stacks was the same on both, while ratios between stacks moved by
  up to 41% (relative to Go by up to 36%; [the two machines compared](platforms.md)). Orders transfer better
  than ratios, and ratios better than absolute numbers (`make compare`).
- **One machine per architecture.** One Apple M4 Max (arm64) and one AMD Ryzen 7 H 255 (x86-64), in two
  different virtualised set-ups: the results do not describe arm64 or x86-64 systems in general, servers or
  cloud instances, and the difference between the machines was not decomposed into processor, kernel,
  mitigations, virtualisation and shared physical cores.
- **The load generator limits the fastest `GET`.** Rust's `GET` at 2 vCPUs is a lower bound on both
  machines (96% and 92% of the ceiling), and more k6 vCPUs did not help on either. Rust's 1-vCPU numbers are
  not limited.
- **Memory most likely includes page cache charged on first read.** Compare memory at 1 vCPU
  ([memory](#memory)).
- **The implementations are not equally economical.** Validators that parse the body twice (.NET, Kotlin,
  Java), Tomcat's limit of 100 requests per connection (Java, Kotlin), Express's `ETag` (NestJS) and
  differently precise decimal types are part of what was measured; their cost was not profiled
  ([known differences](#known-differences-between-the-implementations)).
- **Equality of the answers is shown on the tested inputs.** Some rare inputs are validated differently,
  and the 28-digit types may round differently from the policy on constructed inputs extremely close to a
  half cent ([details](functional-testing.md#differences-on-inputs-the-tests-do-not-send)).
- **A tiny application:** framework, runtime and decimal-arithmetic overhead, no database time; HTTP/1.1
  with keep-alive, no TLS, no authentication.
- **Stacks, not languages.** Each language is represented by one popular framework in its standard
  production configuration. Another framework in the same language (a microframework instead of
  Symfony or NestJS, Fastify instead of Express, Quarkus instead of Spring) or another server setup would
  give different numbers; the results do not rank languages in general.
- **Different decimal types do different work.** Exact arbitrary-precision arithmetic (Go, Kotlin, Java,
  PHP) and bounded precision (28 or 60 digits) all meet the rounding policy, but the in-process numbers
  compare the cost of those designs, not the speed of the languages
  ([financial-arithmetic.md](financial-arithmetic.md#why-the-speed-differs-so-much)).
- **Runtime defaults, no tuning**, one process per container: one Node.js process uses one core for
  JavaScript and one Python process runs Python code on one core at a time (the GIL), which shapes the
  2-vCPU results of NestJS and FastAPI; the 1-vCPU results and CPU time per request compare them on equal
  terms ([1 and 2 vCPUs](#1-and-2-vcpus)).
- **Minutes, not hours:** about 2.7 minutes of load per session; no long-term effects (memory growth,
  repeated old-generation GC).
- **A warm-up of fixed time, not of fixed work.** In the diagnostic the JVM's young generation grew after
  about the same number of calculations at both CPU limits; on the slower machine at 1 vCPU that happened
  during the measured calculation, after the `GET` phase, so those JVM values describe a different state
  from the main machine's ([warm-up](#warm-up)). The warm-up criteria (spread and drift within 5%) did not
  flag every such case.
- **Descriptive statistics.** Five passes per machine, ranges and a non-overlap rule applied to many pairs
  without correction ([statistics](#statistics)).
- **Unexplained variation** in a few sessions is reported, not explained: on the main machine PHP's dips
  at 2 vCPUs and the low passes of Java's and Kotlin's `GET` at 2 vCPUs; on the second machine single
  low windows of .NET at 2 vCPUs and Kotlin's measured calculation at 2 vCPUs below its warm-up plateau in
  three passes.
- **Load generator and server share one VM** (different vCPUs, one memory system and kernel).
- **Custom compute harness** instead of JMH, BenchmarkDotNet or Criterion.

---

Previous: [Results on the second machine](results-amd.md) · Next: [Warm-up](warm-up.md) · [All documents](README.md)
