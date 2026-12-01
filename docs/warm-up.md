# Warm-up: how the eight stacks reach full speed, and why the JVM's memory grows under load

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Warm-up

A service does not run at full speed from its first request: just-in-time compilers translate the code
that runs most often, garbage collectors size their heaps, caches fill. A benchmark that measures too
early understates the stacks that need longer. Every session of this study had 90 s of load before its
measured phases, and the last 60 s of it were recorded as a warm-up curve. This page shows those curves for
all eight stacks on both machines, what the late step of Java and Kotlin is, and why they use more memory
under load.

Nothing here was measured again: the tables and charts are generated from the published runs and the JVM
diagnostic (`node benchmarks/warmup.mjs`, run by `make report-reference`). Statements marked as
interpretation are readings of the data, not tested causes.

## How to read the curves

- **Each session** started the container, ran the correctness gate, then 30 s of mixed load (`GET` and
  calculations, 32 connections), six 10 s windows of calculations, the latency phase and the measured
  phases. The measured calculation phase started about 140 s after the load began
  ([methodology](methodology.md#warm-up)).
- **A point** is the calculation throughput of one window as a share of the measured calculation phase:
  100% means the window was as fast as the published result. The curve is the median of five passes.
- **The first 30 s** (mixed load) are not part of the curve. A stack at 100% in its first window warmed up
  within those 30 s or never needed to; the curve cannot tell when.
- The spread between passes and the stability checks fixed before the run are in
  [results.md](results.md#warm-up) and [results-amd.md](results-amd.md#warm-up).

## The curves on both machines

<picture><source media="(prefers-color-scheme: dark)" srcset="images/warmup-apple-dark.svg"><img src="images/warmup-apple.svg" alt="Warm-up curves of the eight stacks on the Apple M4 Max: calculation throughput per 10 s window as a share of the measured phase, at 2 vCPUs and 1 vCPU" width="900"></picture>

<picture><source media="(prefers-color-scheme: dark)" srcset="images/warmup-amd-dark.svg"><img src="images/warmup-amd.svg" alt="Warm-up curves of the eight stacks on the AMD Ryzen 7 H 255: calculation throughput per 10 s window as a share of the measured phase, at 2 vCPUs and 1 vCPU" width="900"></picture>

<!-- gen:summary -->
| Stack | vCPUs | First window, Apple M4 Max | 97% reached, Apple M4 Max | First window, AMD Ryzen 7 H 255 | 97% reached, AMD Ryzen 7 H 255 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Go | 2 | 101% | 31–41 s | 103% | 31–41 s |
| Go | 1 | 101% | 31–41 s | 100% | 31–41 s |
| NestJS | 2 | 101% | 31–41 s | 100% | 31–41 s |
| NestJS | 1 | 102% | 31–41 s | 101% | 31–41 s |
| .NET | 2 | 100% | 31–41 s | 97% | 31–41 s |
| .NET | 1 | 83% | 41–51 s | 55% | 41–51 s |
| Kotlin | 2 | 93% | 41–51 s | 84% | 52–62 s |
| Kotlin | 1 | 89% | 62–72 s | 43% | not by 93 s |
| Rust | 2 | 101% | 31–41 s | 97% | 31–41 s |
| Rust | 1 | 101% | 31–41 s | 100% | 31–41 s |
| Java | 2 | 95% | 41–51 s | 81% | 62–72 s |
| Java | 1 | 91% | 62–72 s | 46% | 52–62 s |
| PHP | 2 | 100% | 31–41 s | 99% | 31–41 s |
| PHP | 1 | 99% | 31–41 s | 99% | 31–41 s |
| Python | 2 | 99% | 31–41 s | 99% | 31–41 s |
| Python | 1 | 100% | 31–41 s | 99% | 31–41 s |

Calculation throughput of each 10 s window as a share of the measured calculation phase (median of five passes per machine). The first window is 31–41 s after the load began, after 30 s of mixed load; "97% reached" names the first window whose median was at 97% or more. The measured phase starts about 140 s after the load began.
<!-- /gen:summary -->

What the curves show:

- **Go, Rust, NestJS (Node.js), PHP and Python** were at their final speed from the first window on both
  machines: every window between 97% and 104% of the measured phase (median of the passes).
- **.NET** was at 97–100% from the first window at 2 vCPUs. At 1 vCPU its first window reached 83% on the
  Mac and 55% on the AMD machine, the second 97–99%. The cause was not investigated.
- **Java and Kotlin** took longest, in two stages:
  - At 1 vCPU on the slower AMD machine the first window reached only 43–46%. The JVM diagnostic logged
    the JIT compiler still at work then: it compiled another 296–336 methods with its optimizing compiler
    (C2) in that window, on the only vCPU the requests also had. On the Mac the first window was at 89–95%.
  - A later step followed. On the Mac it came at 1 vCPU in the window starting at 62 s (from 89–92% to
    98–100%); at 2 vCPUs it came before the first window (the smaller rise into the second window there,
    from 93–95% to 99–100%, is not this step: the memory did not rise then, and it was not explained). On
    the AMD machine Java and Kotlin rose by 8–21% in one step into the third or fourth window (52–72 s) at
    2 vCPUs (Kotlin's curve ends above 100% there because in three passes its measured phase was 6–12%
    below its last windows; this was not explained), and at 1 vCPU only after the 90 s warm-up, during the
    measured calculation phase: Kotlin's measured phase was 7–11% above its last windows and Java's
    1.5–2.9%. Their values at 1 vCPU on that machine therefore describe a state before or during the step,
    as its [results](results-amd.md) note.

The practical point is the one the study used: **check the curve, not the clock.** A fixed warm-up of
30 s would have understated Java, Kotlin and .NET at 1 vCPU on both machines, and 90 s was not enough for
the JVM on the slower one.

## The JVM's step: the first full garbage collection

<picture><source media="(prefers-color-scheme: dark)" srcset="images/warmup-jvm-dark.svg"><img src="images/warmup-jvm.svg" alt="Java and Kotlin in the JVM diagnostic: throughput per window and container memory per second, with the first full garbage collection marked; the throughput step and the memory rise come at the collection" width="900"></picture>

A diagnostic after the main passes on the AMD machine ran Java and Kotlin with 240 s of warm-up, three
passes at 1 and 2 vCPUs, each once with JVM logs (garbage collection, JIT compilation, safepoints) and once
without ([full report](../results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/README.md)).

**Measured:**

- In all 12 logged sessions the step came right after the JVM's first full garbage collection under load.
  In the 12 sessions without logs it came right after the container's memory rose by 61–68 MiB at the same
  point. The logs did not change the behaviour.
- The collection came after about the same number of requests at both CPU limits (Kotlin 0.77–0.82
  million, Java 0.82–0.86 million, nearly all of them calculations), so it came later where the throughput
  is lower: 54–58 s after the load began at 2 vCPUs, 100–113 s at 1 vCPU.
- Until then the Serial collector's young generation, where new objects are created, kept its start-up
  size of about 10–12 MiB and was collected more than a hundred times a second. The full collection
  enlarged it to 76.8 MiB; afterwards it was collected about six times less often, and the share of time
  spent in collection pauses fell to about a fifth.
- No burst of JIT compilations or deoptimizations and no change in the number of threads coincided with
  the step: the compiler had done most of its work earlier.

<!-- gen:jvmstep -->
|  | Kotlin, 2 vCPUs | Kotlin, 1 vCPU | Java, 2 vCPUs | Java, 1 vCPU |
| --- | ---: | ---: | ---: | ---: |
| First full collection under load: after requests | 774,000–822,000 | 808,000–811,000 | 818,000–819,000 | 863,000 |
| … after seconds of load | 54–56 | 100–102 | 57–58 | 111–113 |
| Young generation before → after, MiB | 9.6 → 76.8 | 10.9 → 76.8 | 11.2 → 76.8 | 11.8 → 76.8 |
| Young collections per second, before → after | 219 → 34 | 123 → 19 | 191 → 32 | 110 → 18 |
| Share of time in GC pauses, before → after | 15.0% → 3.0% | 8.4% → 1.6% | 12.8% → 2.7% | 7.0% → 1.4% |
| Throughput, window after / window before | 1.25 | 1.12 | 1.19 | 1.10 |

The 12 logged sessions of the diagnostic (three passes per column; median, or the range of the passes where two values are given). "Before" and "after" are the last whole 10 s window before the first full collection and the first whole window after it.
<!-- /gen:jvmstep -->

**Interpretation.** At that collection the JVM took more memory and collected far less often, and its
throughput rose. That the less frequent collection causes the step is the most likely reading, not a
tested one: the pause time alone accounts for about 60% of the gain (45–73% in a session), and the same
collection also enlarged and compacted the rest of the heap. A run with a fixed young generation from the
start (for example `-Xmn`), which should remove the step if this reading is right, was not made.

## Why Java and Kotlin use more memory under load

In the main results at 1 vCPU, Java's container used 143 MiB idle and 397 MiB under load on the Mac, and
Kotlin's 169 and 419 MiB; the next highest under load was NestJS with 95 MiB. The GC logs of the
diagnostic show where the difference goes. They were taken on the AMD machine only, where the totals were
close to the Mac's (table below).

1. **The heap grows nearly to the JVM's default maximum.** Under a 1 GiB container limit the JVM chooses
   the Serial collector, starts with a 16 MiB heap and allows at most 256 MiB, a quarter of the limit;
   every log states that maximum. Before the load the heap was 36–44 MiB; under load it grew to
   247.4–247.5 MiB, and it stayed there until the end of every session.
2. **The old generation fills, then the memory is kept.** With the small young generation collected
   110–226 times a second, objects that survived those collections were moved ("promoted") to the old
   generation, which the JVM enlarged step by step to about 171 MiB. At the first full collection most of
   it was no longer in use: the old generation went from about 171 MiB to 28–37 MiB in use. The JVM did not
   return the space: the old generation kept its size, and the young generation was enlarged to 76.8 MiB at
   the same moment.
3. **The heap is most of the rise.** Under load the container's anonymous memory rose by 243–295 MiB, of
   which the heap accounts for 203–211 MiB. Class metadata (metaspace) added 2–3 MiB. The rest grew by about
   30–85 MiB: native memory the logs do not break down (the JIT compiler's code, thread stacks, the
   collector's own data and the like).
4. **Kotlin's extra memory.** Kotlin's class metadata was about 12 MiB larger than Java's (55 against
   43 MiB before the load), which fits the extra libraries it loads (the Kotlin standard library,
   kotlin-reflect and Jackson's Kotlin module); the classes were not counted. The rest of the difference is
   in the part the logs do not break down.

<!-- gen:memory -->
|  | Java | Kotlin |
| --- | ---: | ---: |
| Main passes, 1 vCPU: idle → under load, Apple M4 Max | 143 → 397 | 169 → 419 |
| Main passes, 1 vCPU: idle → under load, AMD Ryzen 7 H 255 | 144 → 414 | 173 → 428 |
| Diagnostic: container memory (anonymous) before the load → at the end | 110–145 → 390–414 | 161–173 → 410–430 |
| Heap reserved by the JVM (young + old generation) → at the end | 37.8–38.6 → 247.4–247.5 | 36.4–44.3 → 247.5 |
| … of it the young generation / the old generation at the end | 76.8 / 170.6–170.7 | 76.8 / 170.6–170.7 |
| Old generation in use at the first full collection → right after it | 170.6–170.7 → 28.1–28.6 | 170.6–170.7 → 36.5–37.0 |
| Class metadata (metaspace) → at the end | 42.6–43.4 → 45.6 | 54.3–55.1 → 57.4–57.6 |
| Rest of the anonymous memory (not broken down by the logs) → at the end | 28.4–64.5 → 97.2–120.7 | 68.8–75.9 → 105.3–124.5 |
| Rise of the container memory under load / of it the heap | 248–295 / 209–210 | 243–262 / 203–211 |

MiB. Main passes: the median of five passes, as in the results. Diagnostic: the 12 logged sessions on the AMD machine (three passes at 1 and 2 vCPUs per stack; the range of the six sessions): the container's anonymous memory from the per-second samples (the last sample before the load and the last of the session), the heap and metaspace sizes the GC log reports at the last collection before the load and at the last one of the session. The JVM logged a maximum heap of 256 MiB in every session, and every session had one full collection under load.
<!-- /gen:memory -->

**What it means.** Most of the JVM backends' memory under load is heap that the JVM allows itself by
default. It did not keep growing: after the first full collection the container's memory stayed flat for
the rest of each session, about 200 s at 1 vCPU and 260 s at 2 vCPUs. A smaller maximum heap
(`-Xmx`, or `-XX:MaxRAMPercentage`) would cap it; how that would change the throughput and the step was
not measured, because the study keeps every runtime's defaults
([why defaults](methodology.md#what-is-compared)).

On the Mac no GC logs were taken. Its totals were close to the AMD machine's, and in every session where
the step was visible the container's memory rose by 62–88 MiB in the window of the step or the one before
it, on both machines. The same mechanism is therefore consistent with the Mac's data, but it was not
logged there.

---

Previous: [Methodology](methodology.md) · Next: [Decimal arithmetic for money](financial-arithmetic.md) · [All documents](README.md)
