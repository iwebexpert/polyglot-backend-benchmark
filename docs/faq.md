# FAQ: backend benchmark of Go, Rust, Java, Kotlin, C#, Node.js, PHP and Python

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › FAQ

Short answers to the questions this study raises most often. Numbers are from the reference run of
29 November 2026 ([results.md](results.md)): five passes, the median unless a range is given.

## Which language is the fastest?

In this setup, Rust with Axum served the most requests per second, and .NET and Rust computed the decimal
payment fastest. That does not make one language faster for every service: the study compares one
popular framework per language in its default production configuration, on a workload without a
database. At a moderate load of 2,000 requests per second every backend had a p99 under 1.2 ms in every
pass on the main machine (PHP's was about 2.2 ms on the slower second machine, where the same rate kept it
busier), and the choice depends more on the team and the domain than on peak throughput
([when to choose which](language-comparison.md#when-to-choose-which)).

## Why are PHP and Python so much slower here?

Mostly the cost per request of the interpreter and the framework, and the process model. Python runs one
Uvicorn process per container, so one core runs Python code at a time (the GIL); PHP runs FrankenPHP's
default of two worker threads per vCPU with the full Symfony kernel. Both would serve more with more
processes or containers, as production deployments usually do. Python's arithmetic is in fact fast (its
`decimal` module is written in C); PHP's exact `BcMath\Number` power is the slowest decimal here.

## Why not run Node.js in cluster mode or Python with several workers?

The study uses runtime defaults and one process per container for every stack: it is common container
practice ([FastAPI's deployment documentation](https://fastapi.tiangolo.com/deployment/docker/#one-process-per-container) recommends it, for example), and tuning one stack and not
the others would bias the comparison. Scaling out is done with more containers. The 1-vCPU results and
the CPU time per request compare the single-process runtimes on equal terms.

## How do the stacks scale from 1 to 2 vCPUs?

Every backend is measured at both. For the calculation, the throughput at 2 vCPUs was 0.93–0.94 of twice
the 1-vCPU value for Java and Kotlin, 0.79–0.89 for Go, PHP, .NET and Rust, and 0.50 for NestJS and
FastAPI, which run one process in their default configuration and therefore use one core whatever the
limit. That is a property of the configuration, not of Node.js or Python. At 1 vCPU, where every runtime
had one core, NestJS was close to Java and Kotlin on the main machine (17,500 against 18,400–19,000
calculations per second); on the second machine it was 26–34% below them. The JIT runtimes need a long
warm-up on one core: on the main machine the JVM reached its plateau after about a minute, within the
study's 90 s; on the slower second machine it did not ([details](methodology.md#warm-up)).

## Why is memory compared at 1 vCPU?

On the main machine the 2-vCPU values depended on the order of the run (.NET 92 against 22 MiB at idle),
while the 1-vCPU values did not. The most likely cause is the page cache: the memory metric (`docker stats`)
includes image files charged to the container that reads them first, and the 1-vCPU session always
followed the same image's 2-vCPU session; a check after the run supports this but does not prove it for
the passes. On the second machine the two limits agreed within 2.5 MiB ([details](methodology.md#memory)).

## Why are .NET and Rust so fast at decimal arithmetic?

`System.Decimal` and `rust_decimal` are 128-bit values (a 96-bit integer with a scale) with integer
arithmetic on a fixed size: the numbers need no heap allocation, and every product and quotient is rounded
to 28–29 significant digits. Go, Java, Kotlin and PHP compute `(1 + r)^n` exactly with
arbitrary precision, which means numbers with thousands of digits for a 30-year loan
([why the speed differs](financial-arithmetic.md#why-the-speed-differs-so-much)).

## Is 28-digit precision enough for money?

For the inputs tested, yes: the 28-digit types gave the same cent as exact arithmetic on every one of the
tens of thousands of inputs. That is an empirical result, not a proof for every input: for constructed
loans of about $10,000,000,000 and more whose payment lies extremely close to a half cent, a model of .NET's
calculation gives a different cent (not run against the backends;
[details](functional-testing.md#differences-on-inputs-the-tests-do-not-send)). Arbitrary-precision types
remove the limit at a cost in speed.

## Why is money sent as a string?

JavaScript clients parse JSON numbers into 64-bit binary floats, which cannot represent most decimal
amounts exactly. A decimal string with a pattern (`"2398.20"`) is exact in every language and is checked
by every validator.

## Why is the JVM's memory use so high?

Idle at 1 vCPU, Java's container used 143 MiB and Kotlin's 169 MiB (Go 6.7 MiB); under load 397 and
419 MiB. The GC logs of a diagnostic on the second machine show where it goes. Idle, about 40 MiB was heap,
43 MiB (Java) or 55 MiB (Kotlin) class metadata, and the rest other native memory. Under a 1 GiB limit the
JVM allows its heap up to a quarter of the limit, 256 MiB, and under load the heap grew from 36–44 MiB to
about 247.5 MiB: most of the rise (203–211 of 243–295 MiB). Objects that survived the frequent young collections
filled the old generation; the first full collection freed most of it, but the JVM kept the memory, and the
container's memory stayed flat from then on ([details and charts](warm-up.md#why-java-and-kotlin-use-more-memory-under-load)).
A smaller maximum heap, class-data sharing or the AOT cache, and GraalVM native images are meant to reduce
memory or start-up time; none of them was measured, because the study keeps every runtime's defaults.

## Why do Java and Kotlin both use Spring Boot?

To compare the language with everything else held constant: the same framework, build tool, JVM and
`BigDecimal` code. The result on the main machine: the same arithmetic and, at 2 vCPUs, overlapping
throughput; at 1 vCPU Kotlin served 3% more calculations and Java 8% more `GET` requests. On the second
machine the 1-vCPU values of both were measured at different points of their warm-up, so they are not a
fair comparison there. Memory, start-up, build time and code size differ more
([Java vs Kotlin](compare/java-vs-kotlin.md)).

## Why does the JVM's throughput jump during the warm-up?

Most likely because its garbage collector enlarges the young generation; that is what coincides with the
jump, but it was not tested by changing the JVM's settings. Under the 1 GiB limit the JVM runs the Serial
collector, whose young generation keeps its start-up size of about 10–12 MiB until the first full
collection under load; then it grows to 77 MiB and the collector runs six times less often. A diagnostic
found the jump right after that collection in all 12 sessions with JVM logs, and at the matching rise of
memory in all 12 control sessions; the collection came after about 0.8 million calculations, so a slower
machine or a smaller CPU limit reaches it later. The less frequent pauses account for about 60% of the gain;
the same collection also grew and compacted the heap
([details](../results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/README.md)). The JIT
compiler had done most of its work earlier. Charts of this step and the warm-up curves of all eight stacks
are on the [warm-up page](warm-up.md).

## Does the ranking hold on another machine?

On the one other machine measured, the order did; the sizes did not. The full protocol ran again on an
AMD Ryzen 7 H 255 (x86-64, Linux in a KVM virtual machine) with the same Dockerfiles, base images and
checks: the order of the eight stacks was the same in all four throughput measurements, with one more tie
(Java and Kotlin, `GET` at 1 vCPU). The absolute numbers were 47–67% of the Mac's, and ratios between stacks
moved by up to 41% (for example NestJS reached 72% of Go's calculations at 1 vCPU on the Mac and 55% on
AMD). With the stacks this far apart an unchanged order is expected; two machines are not a sample of their
architectures ([the two machines compared](platforms.md)).

## Why was the AMD machine slower?

Its backends needed 1.5–2.1× the CPU time per request (at 1 vCPU that is the throughput ratio itself), and
the load generator needed 1.6–1.7× against nginx. For Java, Kotlin, .NET and PHP most of the difference is
outside the money arithmetic: in-process, Java and Kotlin computed as fast as on the Mac. For Rust and
Python the arithmetic itself slowed about as much as their requests. Which part of the set-up (processor,
kernel, CPU vulnerability mitigations, KVM, shared physical cores) costs what was not measured
([details](platforms.md#where-the-difference-comes-from-cpu-time-per-request)).

## Can I trust numbers from one machine?

Treat them as an order and as ratios measured under identical conditions, not as absolute capacity. Full
mode runs five independent passes, each with the backends in a different order, and reports the median and
the range; where the ranges of two stacks overlap, neither is called faster. The study's second machine
kept the order but moved some ratios by up to 41%, so a few percent between two stacks on one machine says
little about another. The load generator's ceiling is
measured, the host's activity outside Docker is recorded, the rules for excluding data were fixed before
the run, and every response under load is checked byte for byte. Run `make research MODE=full` and `make compare` on your machine to see how
the ratios transfer, and share the result ([CONTRIBUTING.md](../CONTRIBUTING.md)).

## Is this a production-ready mortgage calculator?

No. It is a research and teaching project: the bank programs are fictional, the amounts synthetic, and
repayment schedules, APR, fees, regulation, persistence and security are out of scope
([what a production system would add](financial-arithmetic.md#what-a-production-system-would-add)).
The API has no authentication, and the containers publish their ports on all network interfaces: run it
on a trusted network ([security notes](../README.md#security)).

## Why these frameworks?

Each backend's README explains the choice with the alternatives considered, for example
[FastAPI](../backend-python/README.md), [Symfony](../backend-php/README.md),
[Axum](../backend-rust/README.md) and [Spring Boot for Java](../backend-java/README.md).

---

Previous: [API contracts](api-contracts.md) · Next: [Licences](licenses.md) · [All documents](README.md)
