# Two machines: Apple M4 Max and AMD Ryzen 7 H 255

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Two machines compared

The full benchmark ran twice, on 28–29 November 2026 (UTC), with the same protocol, the same source code, the same
base images (identical digests) and the same correctness checks: on an **Apple M4 Max** (arm64, Docker
Desktop on macOS; the [main reference](results.md)) and on an **AMD Ryzen 7 H 255** (x86-64, Docker Engine
on Ubuntu in a KVM virtual machine; [its results](results-amd.md)). This page sets the two side by side.

How to read it:

- **Each machine is summarised on its own** (the median of its five passes, the range of the passes);
  only ratios cross between them. The two samples are never pooled.
- **Measured** statements report numbers from the raw data. **Interpretation** marks an explanation that
  fits the numbers but was not tested; **not explained** marks what the data do not explain.
- **Two particular machines, not two architectures.** Each result belongs to one processor in one
  virtualised set-up. Nothing here says how arm64 or x86-64 systems perform in general.

Every table between the generated markers comes from the raw data of both runs
(`node benchmarks/platforms.mjs`, run by `make report-reference`).

## Summary

1. **The order of the stacks was reproduced.** *Measured:* in all four throughput measurements (`GET` and
   the calculation, 2 vCPUs and 1 vCPU) the eight stacks came in the same order on both machines
   (Spearman's ρ = 1.00 on the medians). The ties were the same, with one addition: at 1 vCPU Java's and
   Kotlin's `GET` ranges overlap on AMD, where both were measured before the JVM's warm-up step (6). With
   eight stacks spread over a factor of 24–31, an unchanged order is a weak test; the ratios (4) are the
   stronger one.
2. **The AMD machine served 47–67% of the Apple machine's requests per second**, 56–58% on average
   (geometric mean over the stacks). *Measured:* at 1 vCPU the backends were busy on both machines, so
   their CPU time per request was 1.5–2.1× higher on AMD, the same factor seen from the other side. The load
   generator (the same k6 image, built for each architecture) needed 1.6–1.7× the CPU time per request
   against nginx.
3. **The arithmetic alone does not explain the gap for every stack.** *Measured:* in-process, without HTTP,
   Java and Kotlin computed the money arithmetic as fast on both machines (0.98–1.07×) and .NET and PHP took
   1.12–1.23× as long, far less than the 1.5–1.9× of their requests; Go (1.3–1.4×) and NestJS (1.4–1.8×)
   slowed somewhat less than their requests, Rust (1.5–1.9×) and Python (1.6–1.7×) about as much. *Not
   separated:* how much of the gap comes from the processor running the same code more slowly and how much
   from the kernel, the mitigations, the virtualisation or two busy vCPUs sharing a physical core.
4. **The ratios between stacks moved.** *Measured:* NestJS (0.47–0.49 of the Apple values) and .NET
   (0.47–0.54) lost the most; Go's calculation (0.62–0.65), Python (0.62–0.63) and PHP's `GET` (0.62–0.64)
   among the least, and Kotlin's calculation at 1 vCPU (0.67), which the warm-up step affects (6). Across
   all 28 pairs a ratio changed by up to 41% (Kotlin over NestJS for the calculation at 1 vCPU: 1.08× on
   Apple, 1.53× on AMD), relative to Go by up to 36% (NestJS); 19 of the 112 pair-and-measurement ratios
   changed by more than 25%. The order stayed; the sizes of the differences did not.
5. **Scaling from 1 to 2 vCPUs followed the same pattern.** NestJS and FastAPI 0.50–0.51 on both (one
   process each); the others 0.79–0.95 for the calculation.
6. **The JVM's warm-up depends on the amount of work, so on the machine.** *Measured:* Java and Kotlin gain
   throughput in one step during the warm-up: by 6–10% into window 4 on Apple at 1 vCPU and by 8–21% into
   window 3 or 4 on AMD at 2 vCPUs; on AMD at 1 vCPU the step came only during the measured calculation. In
   a diagnostic on the AMD machine the step followed the JVM's first full garbage collection under load in
   all 12 logged sessions, after about the same number of calculations at both CPU limits, and the
   container's memory rose at the same point in all 12 control sessions. *Interpretation, not tested by
   intervention:* the step is most likely the effect of the young generation's enlargement at that
   collection. *Consequence:* on AMD at 1 vCPU, Java's and Kotlin's `GET` and Java's calculation were
   measured mostly before the step ([below](#warm-up-and-the-jvm)).
7. **Memory.** *Measured:* idle memory of the JVM, .NET, NestJS and Python was within −5% to +2% of the
   Apple values (under load −8% to +4%); Rust, Go and PHP used 16–71% less on AMD, for reasons not
   investigated. *Measured on AMD:* the `file` part of .NET's and PHP's memory is shared memory, not cached
   files, and the 2-vCPU values did not depend on the order of the run.
8. **Cold start took 1.8–2.7× as long on AMD** at 1 vCPU. *Measured:* Go and Rust 227–232 ms against
   83–90 ms on Apple. *Interpretation:* Go and Rust start their own process in milliseconds, so most of
   their time on AMD is probably Docker creating and starting a container on this VM; a container-creation
   benchmark was not run.

<picture><source media="(prefers-color-scheme: dark)" srcset="images/platforms-throughput-dark.svg"><img src="images/platforms-throughput.svg" alt="Calculation throughput of the eight stacks on the two machines at 2 vCPUs and 1 vCPU" width="900"></picture>

## The two set-ups

<!-- gen:setup -->
|  | Apple M4 Max | AMD Ryzen 7 H 255 |
| --- | ---: | ---: |
| Processor | Apple M4 Max | AMD Ryzen 7 H 255 w/ Radeon 780M Graphics |
| Where Docker ran | Docker Desktop (Docker Engine 29.9.3): a Linux VM (kernel 7.0.14-linuxkit) with 14 vCPUs and 7.7 GiB, on macOS 26.7.1 | Docker Engine 29.10.1 on Ubuntu 24.04.5 LTS (kernel 6.8.0-151-generic) in a KVM VM with 14 vCPUs and 31.3 GiB |
| Architecture | aarch64 | x86_64 |
| Measurements (UTC) | 2026-11-28 23:19 – 2026-11-29 03:42, 15,726 s | 2026-11-29 13:07 – 2026-11-29 17:31, 15,875 s |
| Passes, sessions | 5, 80 | 5, 80 |
<!-- /gen:setup -->

What was the same: the protocol ([`benchmarks/config/full.json`](../benchmarks/config/full.json)), the
pinning inside Docker (backend on vCPUs 2–3 or 2, k6 on 4–11, in-process runs on 4–7), the 1 GiB limit,
the five pass orders, the correctness gate and byte-for-byte checks, the rules for excluding and flagging
data, and every base image (the same 17 digests). The images were built on each machine for its own
architecture from the same Dockerfiles.

What was different, beyond the processor:

- **What a vCPU is.** The M4 Max has no simultaneous multithreading: a vCPU of the Docker Desktop VM runs
  on a whole core, performance or efficiency, as macOS schedules it. The AMD processor has 8 cores with
  2 hardware threads each; the KVM VM's 14 vCPUs are not pinned to them, and the VM sees 14 single-thread
  cores, so it cannot keep two busy vCPUs off the same physical core.
- **The virtualisation and the kernel.** Docker Desktop's LinuxKit VM (kernel 7.0.14, 7.7 GiB) on macOS
  against Docker Engine on Ubuntu 24.04 (kernel 6.8.0, 31.3 GiB) in a Proxmox KVM VM.
- **CPU vulnerability mitigations.** The AMD VM's kernel runs with Safe RET (SRSO), CPU buffer clearing
  (TSA), Spectre v1 barriers and Speculative Store Bypass disabled through `prctl`
  ([`run/system-before.txt`](../results/reference/2026-11-29-amd-ryzen-7-h-255/run/system-before.txt) lists
  them). These make kernel work more expensive; their share of the results was not measured.
- **Frequency** was controlled on neither machine; the AMD VM cannot see the host's CPU frequency at all.
- **What the host monitor sees.** On macOS, all processes outside Docker Desktop; on Linux, all tasks
  outside the benchmark's cgroup slice and the Docker daemons, plus CPU steal time (what the hypervisor
  took from the VM) and interrupt time ([methodology](methodology.md#a-second-machine)).

## Validity

<!-- gen:validity -->
|  | Apple M4 Max | AMD Ryzen 7 H 255 |
| --- | ---: | ---: |
| Wrong or failed responses (all phases) | 0 | 0 |
| Dropped requests at the fixed rate | 0 | 0 |
| Other containers before a block, highest | 0.13 cores | 0.00 cores |
| Activity outside the benchmark, 30 s samples (100% = one core) | median 5%, highest 372%, longest run above 100%: 6 | median 0%, highest 2%, longest run above 100%: 0 |
| CPU steal | not visible from macOS | median 0.3%, highest 3.8% |
| Sessions excluded | 0 | 0 |
| Sessions flagged: spread of windows 4–6 above 5% | 2 | 5 |
| Sessions flagged: drift of the measured phase above ±5% | 3 | 8 |
| Values at the load generator's limit (†), 2 vCPUs | Rust `GET` | Rust `GET` |
<!-- /gen:validity -->

Both runs met every validity rule fixed in advance; nothing was excluded. The AMD VM saw almost no
activity outside the benchmark and little CPU steal (median 0.3%, highest 3.8%). The flags are warm-up flags: on AMD, five spread flags (.NET at 2 vCPUs in three
passes and at 1 vCPU in one, PHP at 2 vCPUs in one) and eight drift flags (Kotlin at 1 vCPU in every pass,
Kotlin at 2 vCPUs in three); they are discussed [below](#warm-up-and-the-jvm). Flagged values stay in the
results.

## Throughput

<!-- gen:throughput -->
**2 vCPUs** (req/s, median of five passes, range of the passes):

| Stack | `GET`, Apple M4 Max | `GET`, AMD Ryzen 7 H 255 | AMD / Apple | Calculation, Apple M4 Max | Calculation, AMD Ryzen 7 H 255 | AMD / Apple |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Go | 131,433 (129,854–135,547) | 72,645 (71,860–73,624) | 0.55 | 38,585 (38,360–40,318) | 24,925 (24,590–25,311) | 0.65 |
| NestJS | 50,052 (49,585–50,270) | 24,360 (24,207–25,131) | 0.49 | 17,632 (17,235–17,786) | 8,380 (8,315–8,454) | 0.48 |
| .NET | 193,586 (190,544–199,351) | 100,799 (97,306–103,101) | 0.52 | 100,828 (100,649–100,974) | 53,199 (52,141–54,406) | 0.53 |
| Kotlin | 93,620 (75,867–96,828) | 50,814 (47,887–54,276) | 0.54 | 35,506 (33,494–35,890) | 21,473 (19,955–22,440) | 0.60 |
| Rust | 243,862 † (236,093–253,261) | 140,648 † (135,543–142,488) | 0.58 | 178,543 (167,117–185,228) | 110,190 (107,172–111,727) | 0.62 |
| Java | 95,827 (78,236–101,669) | 51,800 (50,761–55,050) | 0.54 | 34,442 (33,137–35,028) | 21,187 (21,065–21,398) | 0.62 |
| PHP | 9,921 (9,794–9,946) | 6,318 (6,238–6,411) | 0.64 | 5,742 (5,636–6,009) | 3,328 (3,316–3,333) | 0.58 |
| Python | 14,313 (14,283–14,413) | 9,078 (8,935–9,208) | 0.63 | 8,343 (8,273–8,419) | 5,196 (5,030–5,202) | 0.62 |

**1 vCPU** (req/s, median of five passes, range of the passes):

| Stack | `GET`, Apple M4 Max | `GET`, AMD Ryzen 7 H 255 | AMD / Apple | Calculation, Apple M4 Max | Calculation, AMD Ryzen 7 H 255 | AMD / Apple |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Go | 78,578 (78,499–79,617) | 47,653 (47,013–47,713) | 0.61 | 24,265 (24,211–24,937) | 15,129 (15,033–15,208) | 0.62 |
| NestJS | 50,210 (49,237–50,866) | 24,315 (23,503–24,323) | 0.48 | 17,537 (17,478–17,769) | 8,322 (8,247–8,368) | 0.47 |
| .NET | 128,122 (126,669–128,941) | 60,786 (58,782–61,070) | 0.47 | 59,388 (58,727–59,438) | 31,901 (31,005–32,553) | 0.54 |
| Kotlin | 67,305 (66,800–67,703) | 38,524 (37,416–39,762) | 0.57 | 18,987 (18,866–19,129) | 12,691 (12,422–13,018) | 0.67 |
| Rust | 158,927 (157,284–160,764) | 86,653 (86,322–88,315) | 0.55 | 100,251 (99,539–101,310) | 61,966 (61,321–62,179) | 0.62 |
| Java | 72,671 (70,766–73,311) | 38,922 (38,511–39,272) | 0.54 | 18,379 (18,330–18,556) | 11,195 (11,030–11,255) | 0.61 |
| PHP | 6,643 (6,547–6,688) | 4,139 (4,116–4,161) | 0.62 | 3,514 (3,511–3,551) | 1,871 (1,839–1,872) | 0.53 |
| Python | 14,343 (14,252–14,435) | 9,094 (9,065–9,200) | 0.63 | 8,309 (8,272–8,393) | 5,158 (5,132–5,174) | 0.62 |

Geometric mean of the AMD / Apple ratios over the eight stacks: `GET`, 2 vCPUs 0.56, calculation, 2 vCPUs 0.58, `GET`, 1 vCPU 0.56, calculation, 1 vCPU 0.58. † At least 90% of the load generator's ceiling, or k6 busy on at least 90% of its vCPUs: a lower bound.
<!-- /gen:throughput -->

## Is the ranking reproduced?

<!-- gen:ranking -->
| Measurement | Apple M4 Max | AMD Ryzen 7 H 255 | Spearman ρ |
| --- | ---: | ---: | ---: |
| `GET`, 2 vCPUs | Rust > .NET > Go > Java ≈ Kotlin > NestJS > Python > PHP | Rust > .NET > Go > Java ≈ Kotlin > NestJS > Python > PHP | 1.00 |
| calculation, 2 vCPUs | Rust > .NET > Go > Kotlin ≈ Java > NestJS > Python > PHP | Rust > .NET > Go > Kotlin ≈ Java > NestJS > Python > PHP | 1.00 |
| `GET`, 1 vCPU | Rust > .NET > Go > Java > Kotlin > NestJS > Python > PHP | Rust > .NET > Go > Java ≈ Kotlin > NestJS > Python > PHP | 1.00 |
| calculation, 1 vCPU | Rust > .NET > Go > Kotlin > Java > NestJS > Python > PHP | Rust > .NET > Go > Kotlin > Java > NestJS > Python > PHP | 1.00 |

`>`: the pass ranges of the two neighbours do not overlap; `≈`: they overlap, so the measurements do not separate them. Spearman's ρ uses the medians. With eight stacks spread over a factor of 24–31 and most neighbours far apart, an unchanged order is the expected outcome unless the machines differ a lot; the ratios below are the more sensitive comparison.
<!-- /gen:ranking -->

*Measured:* the order of the eight stacks was identical on both machines in all four measurements, and so
were the ties, except one: at 1 vCPU Java served 8% more `GET` requests than Kotlin on Apple, with
separate ranges, while on AMD their ranges overlap. On AMD both were measured before the JVM's warm-up step;
diagnostic sessions on the same machine measured both 7–9% higher after it, with Java about 3% ahead
([warm-up](#warm-up-and-the-jvm)). Every other pair of neighbours is separated on both machines. Within a
machine the order also held pass by pass, except for Java and Kotlin, whose places swapped between passes
at 2 vCPUs on both machines and for `GET` at 1 vCPU on AMD.

The ratios between stacks moved, though. Throughput relative to Go, Apple / AMD:

<!-- gen:relative -->
| Stack | `GET`, 2 vCPUs, Apple / AMD | calculation, 2 vCPUs, Apple / AMD | `GET`, 1 vCPU, Apple / AMD | calculation, 1 vCPU, Apple / AMD |
| --- | ---: | ---: | ---: | ---: |
| Go | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 | 1.00 / 1.00 |
| NestJS | 0.38 / 0.34 | 0.46 / 0.34 | 0.64 / 0.51 | 0.72 / 0.55 |
| .NET | 1.47 / 1.39 | 2.61 / 2.13 | 1.63 / 1.28 | 2.45 / 2.11 |
| Kotlin | 0.71 / 0.70 | 0.92 / 0.86 | 0.86 / 0.81 | 0.78 / 0.84 |
| Rust | 1.86 / 1.94 | 4.63 / 4.42 | 2.02 / 1.82 | 4.13 / 4.10 |
| Java | 0.73 / 0.71 | 0.89 / 0.85 | 0.92 / 0.82 | 0.76 / 0.74 |
| PHP | 0.08 / 0.09 | 0.15 / 0.13 | 0.08 / 0.09 | 0.14 / 0.12 |
| Python | 0.11 / 0.12 | 0.22 / 0.21 | 0.18 / 0.19 | 0.34 / 0.34 |
<!-- /gen:relative -->

*Measured:* most ratios to Go stayed within ±0.1. .NET and NestJS lost ground on AMD (for the calculation
at 2 vCPUs .NET went from 2.61× to 2.13× Go's throughput, NestJS from 0.46× to 0.34×); Kotlin's calculation
at 1 vCPU rose from 0.78× to 0.84×, a value taken while its warm-up step happened. Between all 28 pairs, a
ratio changed by up to 41% between the machines (Kotlin over NestJS, calculation, 1 vCPU: 1.08× to 1.53×),
and 19 of the 112 pair-and-measurement ratios changed by more than 25%. A statement such as "Rust serves
four times as many calculations as Go" held on both machines; "NestJS reaches 72% of Go at 1 vCPU" did not
(55% on AMD). Statements about the order are better supported by this study than statements about exact
ratios, and a difference that is clear on one machine (separate ranges, a few percent) can be a different
size on another.

## Where the difference comes from: CPU time per request

<!-- gen:cost -->
| Stack | `GET`, Apple, µs | `GET`, AMD, µs | AMD / Apple | Calculation, Apple, µs | Calculation, AMD, µs | AMD / Apple |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Go | 12.3 | 20.5 | 1.66 | 40.8 | 64.9 | 1.59 |
| NestJS | 19.6 | 40.2 | 2.05 | 55.9 | 118.2 | 2.11 |
| .NET | 7.6 | 16.2 | 2.13 | 16.5 | 30.6 | 1.85 |
| Kotlin | 14.6 | 25.6 | 1.75 | 51.5 | 76.9 | 1.49 |
| Rust | 6.0 | 11.2 | 1.87 | 9.9 | 15.8 | 1.60 |
| Java | 13.4 | 25.0 | 1.87 | 53.6 | 87.6 | 1.63 |
| PHP | 146.6 | 239.1 | 1.63 | 280.8 | 522.4 | 1.86 |
| Python | 69.4 | 106.6 | 1.53 | 117.4 | 192.9 | 1.64 |

Backend CPU time per request at 1 vCPU (backend CPU time divided by the requests served; the backend used 0.95–1.0 core in these phases on both machines). The load generator against nginx, the same k6 image on both machines: `GET` 30.7 µs of k6 CPU per request on Apple M4 Max, 49.9 µs on AMD Ryzen 7 H 255 (1.63×); calculation 31.8 µs of k6 CPU per request on Apple M4 Max, 53.9 µs on AMD Ryzen 7 H 255 (1.70×).
<!-- /gen:cost -->

*Measured:*

- Every stack needed more CPU time per request on AMD, by 1.49–2.13×. At 1 vCPU the backends were busy
  (0.95–1.0 core) on both machines, so this is the throughput ratio seen from the other side, not
  separate evidence about where the time goes.
- The load generator needed 1.6–1.7× more CPU per request too, driving the same nginx with the same bytes.
  It is the same k6 image, built for each architecture. Per request it runs a JavaScript iteration,
  compares the whole response with the expected bytes, records metrics and collects its own garbage, so it
  is not a measurement of the network path alone; and in these phases about 9.7 busy vCPUs (k6 and nginx)
  shared the AMD machine's 8 physical cores.
- The arithmetic alone (next section) slowed down far less than whole requests for .NET, PHP, Java and
  Kotlin, somewhat less for Go and NestJS, and about as much for Rust and Python.

*Interpretation:* for Java, Kotlin, .NET and PHP most of the extra time per request lies outside the money
arithmetic (HTTP, JSON, framework, system calls, the kernel). For the others the data cannot tell whether
the processor simply runs the same code more slowly or the request path costs more. The candidates (the
processor, a different kernel, the mitigations, KVM against Apple's hypervisor, two busy vCPUs sharing a
physical core) were not separated by these measurements.

## Financial arithmetic in-process

<!-- gen:compute -->
| Stack | One payment, Apple / AMD, µs | Payment batch, Apple / AMD, µs | Offers, 1 thread, Apple / AMD, µs | Offers, 4 threads, Apple / AMD, µs | AMD / Apple |
| --- | ---: | ---: | ---: | ---: | ---: |
| Go | 18.2 / 25.5 | 10.1 / 14.1 | 13.8 / 19.4 | 9.05 / 11.8 | 1.31–1.41 |
| NestJS | 14.8 / 26.7 | 12.8 / 21.6 | 16.9 / 28.1 | 5.48 / 7.39 | 1.35–1.81 |
| .NET | 0.54 / 0.63 | 0.51 / 0.58 | 1.18 / 1.46 | 0.38 / 0.43 | 1.12–1.23 |
| Kotlin | 39.2 / 38.7 | 17.7 / 18.8 | 21.4 / 22.9 | 7.59 / 7.67 | 0.99–1.07 |
| Rust | 0.61 / 1.17 | 0.58 / 1.07 | 1.00 / 1.63 | 0.28 / 0.41 | 1.50–1.91 |
| Java | 38.6 / 37.9 | 17.7 / 18.7 | 21.7 / 23.4 | 7.84 / 7.87 | 0.98–1.07 |
| PHP | 99.7 / 119.0 | 30.4 / 35.7 | 36.3 / 43.0 | 10.2 / 11.9 | 1.16–1.19 |
| Python | 2.74 / 4.61 | 2.89 / 4.91 | 8.07 / 13.5 | 2.37 / 3.76 | 1.58–1.70 |

The domain code in a loop without HTTP, vCPUs 4–7: microseconds per operation, the median of five runs (one per pass). Every checksum equals the oracle's on both machines.
<!-- /gen:compute -->

<picture><source media="(prefers-color-scheme: dark)" srcset="images/platforms-compute-dark.svg"><img src="images/platforms-compute.svg" alt="Time per financial operation in-process on the two machines, log scale" width="900"></picture>

*Measured:*

- The answers are the same on the tested inputs: every checksum of the five runs equals the oracle's on
  both machines, and the differential test and the oracle check gave the same result on both (all 43,000
  requests answered as Go answered them, 74,364 offers without a mismatch;
  [functional checks on AMD](results-amd.md#functional-equivalence)).
- The order of the decimal types barely changed: the two fixed-size 128-bit types (.NET's
  `System.Decimal` and `rust_decimal`, each a 96-bit integer with a scale) are the fastest on both machines, then CPython's `decimal`, then the
  arbitrary-precision types and decimal.js, with PHP's `BcMath\Number` last. Two places swapped: on AMD
  .NET computed the single-thread offers faster than Rust (1.46 against 1.63 µs; on Apple 1.18 against
  1.00), and decimal.js (NestJS) fell behind shopspring/decimal (Go) for one payment and behind
  `BigDecimal` (Java, Kotlin) for the batch and the single-thread offers.
- `BigDecimal` took the same time on both machines (Java and Kotlin, 0.98–1.07×), while the other types
  took 1.12–1.91× as long on AMD.

*Not explained:* why `BigDecimal` ran as fast on the AMD machine as on the M4 Max while every other type
was slower. The JVM was the same version on both, with its own JIT for each architecture; no profile was
taken. See [decimal arithmetic for money](financial-arithmetic.md#why-the-speed-differs-so-much) for what
the types do.

## Scaling from 1 to 2 vCPUs

<!-- gen:scaling -->
| Stack | Calculation, Apple | Calculation, AMD | `GET`, Apple | `GET`, AMD |
| --- | ---: | ---: | ---: | ---: |
| Go | 0.79 (0.77–0.83) | 0.82 (0.81–0.83) | 0.83 (0.82–0.86) | 0.76 (0.76–0.78) |
| NestJS | 0.50 (0.48–0.51) | 0.51 (0.50–0.51) | 0.50 (0.49–0.51) | 0.52 (0.50–0.52) |
| .NET | 0.85 (0.85–0.86) | 0.82 (0.82–0.86) | 0.76 (0.74–0.78) | 0.84 (0.80–0.86) |
| Kotlin | 0.94 (0.89–0.94) | 0.84 (0.79–0.89) | 0.69 (0.56–0.72) | 0.65 (0.62–0.73) |
| Rust | 0.89 (0.83–0.92) | 0.90 (0.86–0.90) | 0.78 (0.74–0.79) † | 0.80 (0.78–0.82) † |
| Java | 0.93 (0.90–0.95) | 0.95 (0.94–0.97) | 0.67 (0.54–0.72) | 0.67 (0.65–0.71) |
| PHP | 0.82 (0.80–0.86) | 0.89 (0.89–0.90) | 0.75 (0.73–0.76) | 0.76 (0.75–0.77) |
| Python | 0.50 (0.49–0.51) | 0.50 (0.49–0.50) | 0.50 (0.49–0.50) | 0.50 (0.49–0.51) |

Throughput at 2 vCPUs divided by twice the throughput at 1 vCPU, per pass: median (range). 1.00 is linear, 0.50 means the second vCPU added nothing.
<!-- /gen:scaling -->

*Measured:* NestJS and FastAPI scaled by 0.50–0.52 on both machines: in their default configuration one
process serves all requests, so the second vCPU added nothing (a property of the configuration, not of
Node.js or Python). The other six scaled by 0.79–0.95 for the calculation on both; the largest change was
Kotlin's calculation (0.94 on Apple, 0.84 on AMD). On AMD both of Kotlin's values are affected by its
warm-up: its 2-vCPU measurement fell below its own plateau in three passes, and its 1-vCPU measurement was
raised by the warm-up step falling into the measured phase; without that rise (+7–11%) the efficiency
would be about 0.91 ([warm-up](#warm-up-and-the-jvm)). Rust's `GET` at 2 vCPUs is limited
by the load generator on both machines (†), so its `GET` scaling is a lower bound.

## Warm-up and the JVM

<!-- gen:warmup -->
| Stack | vCPUs | Machine | 31–41 s | 41–51 s | 52–62 s | 62–72 s | 73–83 s | 83–93 s | Drift, passes 1–5 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Kotlin | 2 | Apple | 93% | 99% | 101% | 101% | 100% | 100% | +0.8% · −0.2% · −0.3% · −5.5% · −0.8% |
| Kotlin | 2 | AMD | 84% | 85% | 97% | 105% | 105% | 107% | −11.6% · −8.3% · −0.4% · +3.3% · −5.8% |
| Kotlin | 1 | Apple | 89% | 90% | 92% | 99% | 100% | 100% | −0.0% · +1.0% · +0.1% · −0.5% · +0.5% |
| Kotlin | 1 | AMD | 43% | 89% | 92% | 93% | 92% | 93% | +7.7% · +7.9% · +9.7% · +7.1% · +10.6% |
| Java | 2 | Apple | 95% | 100% | 100% | 101% | 100% | 100% | −0.4% · −4.7% · −0.2% · −0.6% · +0.8% |
| Java | 2 | AMD | 81% | 83% | 88% | 100% | 100% | 100% | −0.1% · −1.1% · +1.4% · −0.1% · +0.4% |
| Java | 1 | Apple | 91% | 92% | 92% | 98% | 100% | 99% | +1.3% · +0.2% · +1.3% · +0.5% · +0.6% |
| Java | 1 | AMD | 46% | 89% | 97% | 98% | 97% | 98% | +2.3% · +1.5% · +1.8% · +2.9% · +2.5% |
| .NET | 2 | Apple | 100% | 100% | 100% | 100% | 101% | 100% | −0.3% · −0.8% · −0.2% · +0.2% · +0.3% |
| .NET | 2 | AMD | 97% | 102% | 103% | 102% | 101% | 96% | −4.6% · −4.7% · −0.5% · +2.6% · +3.9% |
| .NET | 1 | Apple | 83% | 97% | 97% | 98% | 98% | 98% | +2.3% · +1.3% · +0.7% · +1.6% · +2.1% |
| .NET | 1 | AMD | 55% | 99% | 100% | 101% | 101% | 102% | +0.4% · −4.7% · −2.7% · −0.7% · −1.3% |

Each 10 s window as a share of the measured calculation phase, which starts about 140 s after the load began (median of the passes); the drift compares the measured phase with the median of windows 4–6 in each pass. Go, NestJS, Rust, PHP, Python: every window between 97% and 104% on both machines.
<!-- /gen:warmup -->

*Measured in the main passes:*

- Go, Rust, NestJS, PHP and Python had a flat curve on both machines.
- .NET needed one window at 1 vCPU on both (83% of its final throughput in the first window on Apple,
  55% on AMD), then stayed level. At 2 vCPUs on AMD, single windows of .NET dropped by 5–17% in three
  passes (spread flags); in pass 5 a window lost 17% while .NET's CPU use stayed at 1.92 of 2 cores and
  the activity outside the benchmark was zero. On Apple .NET was level. *Not explained:* the vCPUs did less work in the same CPU
  time; from inside the VM the cause (for example a busy sibling thread of the same physical core, or the
  host's CPU frequency) cannot be seen.
- **Java and Kotlin gain throughput in one step**, after which the curve is flat. As the largest rise
  between windows after the initial ramp, per pass: on Apple at 1 vCPU +6% to +10% into window 4 (62–72 s)
  in every pass; on AMD at 2 vCPUs +8% to +21% into window 3 (Kotlin, four passes) or window 4 (Kotlin once,
  Java in every pass). On Apple at 2 vCPUs a smaller rise of +4% to +9% into window 2 (41–51 s) has a
  different cause (below). On AMD at 1 vCPU no window took the step: Kotlin's windows stayed at 92–93% and
  its measured phase, about 140 s after the load began, was 7–11% higher than its last windows in every pass
  (drift flags); Java's was 1.5–2.9% higher.
- At 2 vCPUs on AMD, Kotlin's measured calculation was below its own warm-up plateau in three passes
  (−5.8%, −8.3%, −11.6%). On Apple, Kotlin had one low `GET` pass at 2 vCPUs (75,867 against a median of
  93,620) and Java two (78,236 and 85,945 against 95,827).

**The diagnostic on the AMD machine** ([details](../results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/README.md)):
Java and Kotlin at 1 and 2 vCPUs, three passes, a 240 s warm-up, each session once with GC, safepoint,
thread and JIT logs (12 logged sessions) and once without (12 control sessions); the logs changed the
throughput by −3.9% to +2.5%.

- *Measured in the 12 logged sessions:* the step came right after the JVM's first full garbage collection
  under load. Until then the Serial collector's young generation kept its start-up size of 10–12 MiB and
  collected 110–226 times per second of load; that collection enlarged it to 76.8 MiB (and the heap to its
  maximum), and young collections fell to 18–35 a second. It came after 0.77–0.86 million requests, nearly
  all calculations, at both CPU limits: 54–58 s into the load at 2 vCPUs, 100–113 s at 1 vCPU. No burst of
  JIT compilations or deoptimizations and no change in the number of threads coincided with it. The time in
  GC pauses accounts for 45–73% of the gain in a session.
- *Measured in the 12 control sessions:* the container's memory rose by 61–68 MiB at the same point, after
  the same number of requests, and the step followed.
- *Measured in the main passes of both machines:* wherever a step was visible, the container's memory rose
  by 62–88 MiB in the same window or the one before (20 of 20 sessions); on AMD at 1 vCPU it rose during the
  measured calculation, not during the earlier `GET` phase, in all ten sessions; on Apple at 2 vCPUs it had
  risen before the first window.
- *Interpretation, not tested by intervention:* the step is most likely the effect of the less frequent
  collection after the young generation's enlargement. The same full collection also grew the heap and
  compacted the old generation, these effects were not separated, and the pause times account for only
  part of the gain. The collection comes after an amount of calculation work (the `GET` requests of the
  main protocol did not bring it forward), so later on the slower machine and at 1 vCPU. Counting the
  calculations of the main AMD passes puts it 3–7 s into Kotlin's 20 s measured phase and 14–16 s into
  Java's, which fits their drifts (+7% to +11% and +1.5% to +2.9%). It also fits the JVM's high p99 at
  1 vCPU on AMD (the fixed-rate phase ran before the enlargement; in the diagnostic, after it, the p99 was
  0.37–0.38 ms).
- *Consequence for the published AMD values:* at 1 vCPU, Java's and Kotlin's `GET` (and the fixed-rate p99)
  were measured before the enlargement and Java's calculation mostly before it. The diagnostic sessions,
  after it, measured `GET` 7–9% higher, Java's calculation about 7% higher and Kotlin's 1–2% higher, with
  their earlier windows within 2% of the main passes. Comparisons that involve these values (Java and
  Kotlin at 1 vCPU on AMD, and their ratios between the machines) carry that difference. The diagnostic's
  values are not merged with the main passes.
- *Not explained:* the 27–55% of the gain in a session that the pause times do not account for; the small
  rise into the second window on Apple at 2 vCPUs (no memory rise there); and the drops of the measured
  phase below the plateau at 2 vCPUs on AMD (two of twelve diagnostic sessions and three main passes of
  Kotlin). During those drops the logs show nothing unusual; the JVM needed 4–8% more CPU time per request,
  and in one main pass it also used less CPU (1.73 of 2 cores).

## Latency at a fixed rate

<!-- gen:latency -->
**2,000 req/s, 2 vCPUs:**

| Stack | p99, Apple, ms | p99, AMD, ms | Backend CPU, Apple, cores | Backend CPU, AMD, cores |
| --- | ---: | ---: | ---: | ---: |
| Go | 0.60 (0.52–0.65) | 0.35 (0.34–0.35) | 0.24 | 0.27 |
| NestJS | 0.43 (0.36–0.58) | 0.54 (0.54–0.55) | 0.17 | 0.30 |
| .NET | 0.77 (0.72–0.95) | 0.32 (0.27–0.34) | 0.28 | 0.38 |
| Kotlin | 0.54 (0.43–0.71) | 0.38 (0.37–0.38) | 0.21 | 0.26 |
| Rust | 0.61 (0.54–0.64) | 0.18 (0.17–0.18) | 0.15 | 0.10 |
| Java | 0.52 (0.43–0.63) | 0.39 (0.39–0.40) | 0.21 | 0.27 |
| PHP | 1.07 (1.03–1.14) | 2.16 (2.13–2.24) | 0.75 | 1.34 |
| Python | 0.55 (0.54–0.57) | 0.89 (0.88–0.90) | 0.28 | 0.50 |

**1,000 req/s, 1 vCPU:**

| Stack | p99, Apple, ms | p99, AMD, ms | Backend CPU, Apple, cores | Backend CPU, AMD, cores |
| --- | ---: | ---: | ---: | ---: |
| Go | 0.63 (0.56–0.72) | 0.31 (0.30–0.32) | 0.11 | 0.13 |
| NestJS | 0.58 (0.42–0.98) | 0.46 (0.44–0.47) | 0.13 | 0.18 |
| .NET | 0.70 (0.67–0.80) | 0.25 (0.24–0.25) | 0.15 | 0.24 |
| Kotlin | 0.65 (0.40–0.98) | 0.93 (0.92–0.94) | 0.12 | 0.15 |
| Rust | 0.63 (0.57–0.63) | 0.18 (0.18–0.19) | 0.08 | 0.05 |
| Java | 0.51 (0.38–0.92) | 0.88 (0.86–0.90) | 0.10 | 0.16 |
| PHP | 0.84 (0.80–0.86) | 2.23 (2.15–2.25) | 0.36 | 0.65 |
| Python | 0.44 (0.33–0.68) | 0.62 (0.62–0.63) | 0.18 | 0.26 |

Median of the passes, range of the passes. The rate is the same number of requests per second on both machines, so it loads the slower machine's backends more: compare the CPU columns before the latencies.
<!-- /gen:latency -->

*Measured:*

- The fixed rates are the same number of requests on both machines, so the slower machine's backends were
  busier: PHP used 1.34 of 2 cores at 2,000 requests per second on AMD and 0.75 on Apple, 0.65 of 1 core at
  1,000 per second against 0.36.
- PHP's p99 was 2.16 ms (2 vCPUs) and 2.23 ms (1 vCPU) on AMD, about twice the Apple values (1.07 and
  0.84 ms).
  *Interpretation:* at about 65% utilisation requests queue more often than at 36–38%, which is enough to
  double the tail.
- The fastest stacks had a lower p99 on AMD than on Apple (Rust 0.18 against 0.61–0.63 ms, .NET 0.25–0.32
  against 0.70–0.77 ms, Go 0.31–0.35 against 0.60–0.63 ms) at a utilisation of 5–24%. *Interpretation:* on
  Apple the median p99 of every stack was 0.43 ms or more, which suggests a floor added by Docker
  Desktop's virtualisation (timers, the VM's network); not tested.
- Java and Kotlin at 1 vCPU had a p99 of 0.86–0.94 ms on AMD in every pass, against 0.38–0.39 ms at
  2 vCPUs and 0.51–0.65 ms on Apple, at a utilisation of only 15–16%; their p90 was almost the same as at
  2 vCPUs (0.28 against 0.26–0.27 ms), so only the tail between the 90th and the 99th percentile moved. On
  AMD this phase ran before the JVM's young generation was enlarged; in the diagnostic, after it, the p99 was
  0.37–0.38 ms ([warm-up](#warm-up-and-the-jvm)).

The study does not rank latencies under 2 ms; these differences describe the machines, not the stacks.

## Memory

At 1 vCPU (MiB, median of the passes):

<!-- gen:memory -->
| Stack | Idle, Apple | Idle, AMD | Under load, Apple | Under load, AMD | AMD idle: anonymous | AMD idle: shared memory | AMD idle: file cache | AMD idle: kernel (slab) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Go | 6.7 | 2.7 | 16.9 | 11.4 | 2.2 | 0.0 | 0.0 | 0.3 |
| NestJS | 66.6 | 65.2 | 94.6 | 87.1 | 60.7 | 0.0 | 0.0 | 1.8 |
| .NET | 22.4 | 21.2 | 45.6 | 47.2 | 9.0 | 10.4 | 0.0 | 0.9 |
| Kotlin | 169 | 173 | 419 | 428 | 171 | 0.0 | 0.0 | 0.7 |
| Rust | 2.4 | 0.7 | 4.9 | 3.7 | 0.3 | 0.0 | 0.0 | 0.2 |
| Java | 143 | 144 | 397 | 414 | 142 | 0.0 | 0.0 | 0.7 |
| PHP | 66.4 | 55.9 | 72.4 | 63.0 | 32.0 | 21.4 | 0.2 | 1.8 |
| Python | 65.4 | 64.0 | 66.1 | 66.1 | 61.3 | 0.0 | 0.0 | 2.4 |

MiB at 1 vCPU, median of the passes. The parts come from `memory.stat` of each AMD session (recorded since this run; the main reference did not record them). File cache: `active_file` + `inactive_file`; the metric itself excludes `inactive_file`.
<!-- /gen:memory -->

*Measured:*

- Where the runtime determines the footprint the two machines agree: Java and Kotlin 143–173 MiB idle,
  .NET 21–22 MiB, NestJS and Python 64–67 MiB (−5% to +2%). Under load Java and Kotlin used 2–4% more on
  AMD.
- Rust (0.7 against 2.4 MiB idle), Go (2.7 against 6.7 MiB) and PHP (55.9 against 66.4 MiB) used less on
  AMD. *Not explained:* the binaries differ by architecture and the kernels differ; the cause was not
  investigated.
- On AMD the runner recorded what the metric consists of. At idle it was anonymous memory, shared memory
  and 0.2–2.4 MiB of kernel memory; no stack had cached files in it (`active_file` 0, `inactive_file` at
  most 0.2 MiB, which the metric excludes anyway). The `file` counter of .NET (10.4 MiB) and PHP
  (21.6 MiB) was shared memory (`shmem` 10.4 and 21.4 MiB). That confirms on this machine what the
  [memory diagnostic](../results/reference/2026-11-29-apple-m4-max/diagnostics/README.md) of the main
  reference could only infer for the same two runtimes.

Idle memory at both CPU limits:

<!-- gen:memorygap -->
| Stack | Apple, 2 vCPUs | Apple, 1 vCPU | AMD, 2 vCPUs | AMD, 1 vCPU |
| --- | ---: | ---: | ---: | ---: |
| Go | 15.7 (6.8–16.5) | 6.7 (6.2–7.0) | 3.1 (3.1–3.3) | 2.7 (2.7–2.9) |
| NestJS | 79.9 (76.7–94.3) | 66.6 (66.5–67.4) | 67.7 (66.3–69.1) | 65.2 (65.2–65.3) |
| .NET | 91.6 (91.0–91.7) | 22.4 (21.8–22.8) | 21.9 (21.6–22.0) | 21.2 (21.1–21.3) |
| Kotlin | 170 (162–260) | 169 (168–173) | 175 (170–177) | 173 (171–181) |
| Rust | 7.6 (2.2–8.0) | 2.4 (2.1–4.6) | 0.8 (0.7–1.0) | 0.7 (0.7–1.1) |
| Java | 200 (134–234) | 143 (139–145) | 146 (131–148) | 144 (137–151) |
| PHP | 165 (163–167) | 66.4 (64.2–67.0) | 57.8 (57.5–58.4) | 55.9 (55.8–56.0) |
| Python | 113 (112–116) | 65.4 (64.6–65.7) | 63.6 (63.6–63.7) | 64.0 (63.7–64.5) |

Idle memory, MiB, median and range of the passes.
<!-- /gen:memorygap -->

*Measured:* on Apple the 2-vCPU values depended on the order of the run (.NET 92 against 22 MiB, PHP 165
against 66 MiB), which is why the study compares memory at 1 vCPU ([methodology](methodology.md#memory)).
On AMD the two limits differ by at most 2.5 MiB, and no session had cached files in its metric.
*Interpretation:* on AMD the images' files were most likely already in the page cache before the passes,
read by the functional checks and the one-pass test run made earlier on the same machine and charged to
those containers, and they stayed there (the VM had 31 GiB of memory against 7.7 GiB for Docker Desktop's
VM). This supports the page-cache explanation of the Apple values but does not prove it for that run.

## Cold start

<!-- gen:coldstart -->
| Stack | Apple, 2 vCPUs | Apple, 1 vCPU | AMD, 2 vCPUs | AMD, 1 vCPU | AMD / Apple, 1 vCPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Go | 90.4 | 83.3 | 227 | 228 | 2.73 |
| NestJS | 375 | 304 | 594 | 668 | 2.19 |
| .NET | 257 | 207 | 460 | 456 | 2.21 |
| Kotlin | 1,724 | 3,297 | 2,983 | 6,133 | 1.86 |
| Rust | 89.6 | 90.1 | 232 | 232 | 2.57 |
| Java | 1,354 | 2,596 | 2,420 | 4,981 | 1.92 |
| PHP | 303 | 208 | 454 | 461 | 2.22 |
| Python | 745 | 579 | 1,057 | 1,060 | 1.83 |

`docker run` to the first successful response, ms, median of five starts per CPU limit. It includes Docker creating the container.
<!-- /gen:coldstart -->

*Measured:* Go and Rust took 227–232 ms on AMD against 83–90 ms on Apple; the other stacks took 1.8–2.2×
as long at 1 vCPU. On AMD the 2-vCPU and 1-vCPU starts of .NET, PHP and
Python were the same (on Apple the 2-vCPU starts were slower, which the page cache would also explain),
and NestJS started faster with 2 vCPUs. The JVM needed about twice as long at 1 vCPU as at 2 on both
machines. *Interpretation:* Go's and Rust's own start-up takes milliseconds, so about 140 ms of the
difference is probably Docker creating and starting the container on this Linux VM rather than the
runtimes; a container-creation benchmark was not run.

## The load generator

<!-- gen:generator -->
|  | Apple M4 Max | AMD Ryzen 7 H 255 |
| --- | ---: | ---: |
| nginx ceiling, `GET`, 2 vCPUs, k6 on 8 vCPUs | 245,458 (228,628–261,435), k6 7.53 cores | 153,827 (152,373–156,534), k6 7.67 cores |
| nginx ceiling, calculation | 237,889 (223,482–241,158), k6 7.56 cores | 143,124 (142,245–145,859), k6 7.71 cores |
| Rust `GET`, 2 vCPUs: share of the ceiling, k6 CPU | 96%, 7.07 cores † | 92%, 7.48 cores † |
| Rust calculation, 2 vCPUs: share of the ceiling | 77% | 76% |
| Next highest share, 2 vCPUs | .NET `GET`, 78% | .NET `GET`, 66% |
| Highest share at 1 vCPU | Rust `GET`, 65% | Rust `GET`, 56% |
| Headroom check, k6 on 10 vCPUs: nginx `GET` / calculation | 252,078 / 217,844 | 154,075 / 151,105 |
| Headroom check: Rust `GET` / calculation | 222,573 / 170,442 | 135,997 / 99,721 |

Medians of the passes. The headroom check repeats nginx and Rust at 2 vCPUs with k6 on vCPUs 4–13 instead of 4–11.
<!-- /gen:generator -->

*Measured:*

- k6 on 8 vCPUs drove nginx to 154,000 `GET` requests per second on AMD (245,000 on Apple). Rust's `GET` at
  2 vCPUs reached 92% of that ceiling with k6 busy on 7.5 of its 8 vCPUs, so on both machines that one value
  is a lower bound (†). Every other value stayed below 80% of the ceiling at 2 vCPUs, and below 60% at
  1 vCPU on AMD.
- With k6 on 10 vCPUs, the nginx ceiling for `GET` did not rise on AMD (154,075 against 153,827), the one
  for the calculation rose in every pass (by 3–6%), and Rust became slower (`GET` −3%, calculation
  −9.5%). On Apple, which has no simultaneous multithreading, Rust also became slower with k6 on 10 vCPUs
  (`GET` −8.7%, calculation −4.5%).
- nginx's own CPU use was not recorded, so the "ceiling" is the limit of k6 and nginx together; that k6 is
  the limiting part rests on k6 being busy on 94–96% of its vCPUs in those phases.

*Interpretation:* on this VM more vCPUs for k6 also means more vCPUs competing for the 8 physical cores:
with the backend's 2 vCPUs and k6's 7.5 cores busy, about 9.5 busy vCPUs share 8 cores, so some cores run
two of them at once, and with k6 on 10 vCPUs more do. That Rust also slowed on Apple shows that something
on k6's side (more k6 threads, their scheduling) can have the same effect without SMT. The headroom check
therefore cannot separate a k6 limit from contention for cores or from nginx's own limit, and Rust's `GET`
at 2 vCPUs stays a lower bound on both machines.

## What this comparison does not show

- **Architectures in general.** One Apple M4 Max (in a Mac Studio) in Docker Desktop and one AMD mobile
  processor in a KVM VM: the set-ups differ in more than the instruction set (hypervisor, kernel, Docker, SMT, memory,
  mitigations, power limits). The numbers say nothing about other arm64 or x86-64 machines, servers or
  cloud instances.
- **Which part of the platform costs what.** The extra CPU time per request on AMD was not decomposed into
  processor, kernel, mitigations, virtualisation and shared physical cores.
- **The same warm-up state.** A warm-up of fixed time put the JVM in different states on the two machines:
  on AMD at 1 vCPU, Java's and Kotlin's `GET` and Java's calculation were measured mostly before the
  young-generation enlargement that came within the warm-up on Apple ([warm-up](#warm-up-and-the-jvm)).
- **The same "vCPU".** A vCPU was a whole core on Apple and an unpinned hardware thread on AMD; the AMD
  values include an unknown amount of contention between threads of the same physical core, most for the
  fastest stacks, whose load generator kept 4–7.5 vCPUs busy.
- **Statistical inference.** The rules for naming a difference are descriptive and the same on both
  machines. If the passes were independent and identically distributed, the range of five passes would
  cover the median with about 94% probability, and two sets of five values without overlap would
  correspond to a two-sided exact rank test with p ≈ 0.008. The passes are not that independent (one
  machine, one session order per pass), the study compares many pairs at once without correction, and the
  differences between the machines are much larger than the spread within one, so these figures describe
  one machine's repeatability, not how a result transfers.
- **Tuned deployments.** Both runs used the same runtime defaults (for example Serial GC and a 256 MiB heap
  for the JVM under a 1 GiB limit, one process for NestJS and FastAPI).

## Data and files

- Main reference: [`results/reference/2026-11-29-apple-m4-max/`](../results/reference/2026-11-29-apple-m4-max/).
- Second machine: [`results/reference/2026-11-29-amd-ryzen-7-h-255/`](../results/reference/2026-11-29-amd-ryzen-7-h-255/),
  with its protocol notes, logs and the [JVM warm-up diagnostic](../results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/README.md).
- Tables of each run on its own: [results.md](results.md), [results-amd.md](results-amd.md).

---

Previous: [Comparisons](compare/README.md) · Next: [Results on the second machine](results-amd.md) · [All documents](README.md)
