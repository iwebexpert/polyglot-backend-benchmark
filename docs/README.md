# Polyglot Backend Benchmark: documentation

[Polyglot Backend Benchmark](../README.md) › Documentation

The full study behind the [README](../README.md): one mortgage-calculation API, the Mortgage Lab demo
application, implemented in Go, Rust,
Java, Kotlin, C# (.NET), TypeScript (Node.js), PHP and Python, checked for identical answers and
benchmarked under identical conditions on two machines (an Apple M4 Max and an AMD Ryzen 7 H 255). Study date: 29 November 2026.

## Where to start

| If you want to… | Read |
| --- | --- |
| see every number and chart | [Results](results.md) |
| compare two stacks you are choosing between | [Comparisons of all 28 pairs](compare/README.md) |
| know which results hold on another machine | [Two machines compared](platforms.md) |
| judge whether the numbers are fair | [Methodology](methodology.md) |
| see how fast each stack reaches full speed, and why Java and Kotlin use more memory under load | [Warm-up](warm-up.md) |
| implement money and rounding correctly | [Decimal arithmetic for money](financial-arithmetic.md) |
| see how equivalence of eight implementations is checked | [Functional equivalence](functional-testing.md) |
| compare the languages as code, not as speed | [Languages and architecture](language-comparison.md) |
| connect a TypeScript frontend to any of the backends | [API contracts](api-contracts.md) |
| get a short answer | [FAQ](faq.md) |
| check licences before reusing code | [Licences](licenses.md) |
| run the benchmark yourself | [benchmarks/README.md](../benchmarks/README.md) |

## All documents, in reading order

1. [Results](results.md): HTTP throughput and latency, CPU time per request, memory, cold start, in-process decimal
   arithmetic, image size, code, dependencies and build times; generated from the raw data in
   [`results/reference/`](../results/reference/).
2. [Comparisons of all 28 pairs](compare/README.md): every pair of the eight stacks on its own page, with
   both sets of numbers, the difference, and the trade-offs beyond performance.
3. [Two machines compared](platforms.md): the same protocol on an Apple M4 Max and an AMD Ryzen 7 H 255:
   what was reproduced (the ranking), what changed (absolute numbers, ratios, latency, warm-up, cold
   start) and what the comparison cannot show.
4. [Results on the second machine](results-amd.md): every table and chart of the run on the AMD machine.
5. [Methodology](methodology.md): environment, CPU pinning, the two modes, load model, correctness gates,
   statistics and limitations.
6. [Warm-up](warm-up.md): how each stack's throughput developed during the warm-up on both machines, the
   JVM's late step at its first full garbage collection, and why Java and Kotlin use more memory under load.
7. [Decimal arithmetic for money](financial-arithmetic.md): the rounding policy, seven decimal types, the
   exact oracle and why their speed differs by two orders of magnitude.
8. [Functional equivalence](functional-testing.md): unit tests, the differential test, the contract check,
   the browser test and the accepted differences.
9. [Languages and architecture](language-comparison.md): the same business rule in eight languages,
   modelling, validation, developer experience, maintenance and when to choose which (expert assessment).
10. [API contracts](api-contracts.md): the OpenAPI documents (3.1, and 3.0 for NestJS), Scalar, the generated
   TypeScript client, Zod and TanStack Query.
11. [FAQ](faq.md).
12. [Licences](licenses.md) of dependencies, runtimes, tools and base images.

Each backend has its own README with the choice of framework and decimal type, the development setup and
the pitfalls met: [Go](../backend-go/README.md), [NestJS](../backend-nest/README.md),
[.NET](../backend-dotnet/README.md), [Kotlin](../backend-kotlin/README.md),
[Rust](../backend-rust/README.md), [Java](../backend-java/README.md), [PHP](../backend-php/README.md),
[Python](../backend-python/README.md).
