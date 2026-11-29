## Findings on this machine

What this run shows about the eight stacks on this machine, from the tables below. How it relates to the
main reference: [the two machines compared](../../../docs/platforms.md).

1. **Valid by the rules fixed in advance.** Five passes, 80 sessions, no wrong or failed response, no
   dropped request; outside the benchmark the VM used at most 2% of one core, CPU steal at most 3.8%.
   Nothing was excluded. Flags: Rust's `GET` at 2 vCPUs is a lower bound (92% of the load generator's
   ceiling, k6 on 7.5 of 8 vCPUs); 13 sessions have warm-up flags (item 5).
2. **The order of the stacks is the main reference's.** Calculations per second at 2 vCPUs: Rust 110,000,
   .NET 53,000, Go 25,000, Kotlin 21,500 and Java 21,200 (the ranges of Kotlin and Java overlap), NestJS
   8,400, Python 5,200, PHP 3,300; at 1 vCPU the same order without overlaps. `GET` at 1 vCPU: Java and
   Kotlin overlap here (see item 5 for why their 1-vCPU values need care).
3. **Scaling from 1 to 2 vCPUs:** NestJS and FastAPI 0.50–0.51 (one process each in their default
   configuration), the others 0.82–0.95 for the calculation and 0.65–0.84 for `GET` (Rust's `GET` is a
   lower bound).
4. **CPU time per calculation at 1 vCPU:** Rust 15.8 µs, .NET 30.6 µs, Go 64.9 µs, Kotlin 76.9 µs, Java
   87.6 µs, NestJS 118 µs, Python 193 µs, PHP 522 µs.
5. **Warm-up.** Go, Rust, NestJS, PHP and Python were level from the first window; .NET needed one window
   at 1 vCPU. Java and Kotlin rose by 8–21% in one step into window 3 or 4 at 2 vCPUs; at 1 vCPU they did
   not take that step within the six windows, and their measured calculation was 7.1–10.6% (Kotlin) and
   1.5–2.9% (Java) above the last windows (drift flags for Kotlin in every pass). Kotlin's measured
   calculation at 2 vCPUs was 5.8–11.6% below its plateau in three passes. A
   [diagnostic](diagnostics/jvm-warmup/README.md) after the run found the step right after the JVM's first
   full garbage collection under load (12 logged sessions; the 12 control sessions show the matching rise
   of memory), which enlarges the young generation from 10–12 to 77 MiB, after about 0.8 million
   calculations; that the enlargement causes the step is the most likely reading, not tested by
   intervention. At 1 vCPU on this machine it came during the measured calculation (the container's memory
   rose by 61–86 MiB in that phase in all ten 1-vCPU sessions), after the fixed-rate and `GET` phases.
   **So at 1 vCPU the JVM values here describe a different state from the main reference's:** diagnostic
   sessions on this machine measured, after the enlargement, `GET` 7–9% higher, Java's calculation about 7%
   higher and Kotlin's 1–2% higher than the main passes. The drops at 2 vCPUs are not explained.
6. **Latency at the fixed rate:** the median p99 was under 1 ms for every stack except PHP, whose p99 was
   2.16 ms at 2,000 requests per second (2 vCPUs, using 1.34 cores) and 2.23 ms at 1,000 per second
   (1 vCPU, 0.65 cores). Java and Kotlin at 1 vCPU had a p99 of 0.86–0.94 ms in every pass, more than twice
   their 2-vCPU value, while their p90 stayed at 0.28 ms.
7. **Memory at 1 vCPU,** idle and under load: Rust 0.7 and 3.7 MiB, Go 2.7 and 11 MiB, .NET 21 and 47 MiB,
   PHP 56 and 63 MiB, Python 64 and 66 MiB, NestJS 65 and 87 MiB, Java 144 and 414 MiB, Kotlin 173 and
   428 MiB. The idle metric consisted of anonymous memory, shared memory (.NET 10.4 MiB, PHP 21.4 MiB) and
   0.2–2.4 MiB of kernel memory; no session had cached files in it, and the 2-vCPU values differ from the
   1-vCPU values by at most 2.5 MiB.
8. **Cold start** (to the first response, 1 vCPU): Go and Rust 228–232 ms, PHP, .NET and NestJS
   456–668 ms, Python 1.06 s, Java 5.0 s and Kotlin 6.1 s (2.4 and 3.0 s at 2 vCPUs). *Interpretation:* Go
   and Rust start in milliseconds, so their values are mostly the time Docker takes to create and start a
   container on this VM.
9. **Decimal arithmetic in-process,** one payment: .NET 0.63 µs, Rust 1.17 µs, Python 4.6 µs, Go 25.5 µs,
   NestJS 26.7 µs, Java 37.9 µs, Kotlin 38.7 µs, PHP 119 µs; every checksum equals the oracle's.
10. **Not explained:** single 10 s windows of .NET at 2 vCPUs dropped by 5–17% in three passes; in the largest
    dip (pass 5) .NET kept using 1.92 of its 2 vCPUs and nothing else ran in the VM. The cause cannot be seen from inside the
    VM (for example a busy sibling thread on the same physical core or the host's CPU frequency).
