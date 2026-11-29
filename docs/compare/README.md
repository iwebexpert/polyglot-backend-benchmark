# Backend language comparisons: all 28 pairs of Go, Rust, Java, Kotlin, C#, Node.js, PHP and Python

[Polyglot Backend Benchmark](../../README.md) › [Documentation](../README.md) › Comparisons

Every pair of the eight stacks, side by side, from one reference run: the same financial API, the same machine, the same limits and the same checks. Study date: 29 November 2026. Below its main table, each page also shows the throughput and a few other values of the same pair on a second machine (an AMD Ryzen 7 H 255 under Linux, the same protocol), and says whether the result there was the same ([the two machines compared](../platforms.md)).

Each page has the measured numbers of both stacks with the difference between them (regenerated from the raw data by `make report-reference`), an analysis of what they show and what they do not, the trade-offs beyond performance, and the caveats that matter for that pair. Each language is represented by one popular framework in its standard production configuration, so these are comparisons of stacks, not verdicts on languages.

## Pick two

Find the row of one stack and the column of the other.

| | **C#** | **Go** | **Java** | **Kotlin** | **Node.js** | **PHP** | **Python** | **Rust** |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **C#** | – | [vs](csharp-vs-go.md) | [vs](csharp-vs-java.md) | [vs](csharp-vs-kotlin.md) | [vs](csharp-vs-nodejs.md) | [vs](csharp-vs-php.md) | [vs](csharp-vs-python.md) | [vs](csharp-vs-rust.md) |
| **Go** | [vs](csharp-vs-go.md) | – | [vs](go-vs-java.md) | [vs](go-vs-kotlin.md) | [vs](go-vs-nodejs.md) | [vs](go-vs-php.md) | [vs](go-vs-python.md) | [vs](go-vs-rust.md) |
| **Java** | [vs](csharp-vs-java.md) | [vs](go-vs-java.md) | – | [vs](java-vs-kotlin.md) | [vs](java-vs-nodejs.md) | [vs](java-vs-php.md) | [vs](java-vs-python.md) | [vs](java-vs-rust.md) |
| **Kotlin** | [vs](csharp-vs-kotlin.md) | [vs](go-vs-kotlin.md) | [vs](java-vs-kotlin.md) | – | [vs](kotlin-vs-nodejs.md) | [vs](kotlin-vs-php.md) | [vs](kotlin-vs-python.md) | [vs](kotlin-vs-rust.md) |
| **Node.js** | [vs](csharp-vs-nodejs.md) | [vs](go-vs-nodejs.md) | [vs](java-vs-nodejs.md) | [vs](kotlin-vs-nodejs.md) | – | [vs](nodejs-vs-php.md) | [vs](nodejs-vs-python.md) | [vs](nodejs-vs-rust.md) |
| **PHP** | [vs](csharp-vs-php.md) | [vs](go-vs-php.md) | [vs](java-vs-php.md) | [vs](kotlin-vs-php.md) | [vs](nodejs-vs-php.md) | – | [vs](php-vs-python.md) | [vs](php-vs-rust.md) |
| **Python** | [vs](csharp-vs-python.md) | [vs](go-vs-python.md) | [vs](java-vs-python.md) | [vs](kotlin-vs-python.md) | [vs](nodejs-vs-python.md) | [vs](php-vs-python.md) | – | [vs](python-vs-rust.md) |
| **Rust** | [vs](csharp-vs-rust.md) | [vs](go-vs-rust.md) | [vs](java-vs-rust.md) | [vs](kotlin-vs-rust.md) | [vs](nodejs-vs-rust.md) | [vs](php-vs-rust.md) | [vs](python-vs-rust.md) | – |

## By language

- **C# (.NET)** (ASP.NET Core Minimal APIs): [C# (.NET) vs Go](csharp-vs-go.md), [C# (.NET) vs Java](csharp-vs-java.md), [C# (.NET) vs Kotlin](csharp-vs-kotlin.md), [C# (.NET) vs Node.js (TypeScript)](csharp-vs-nodejs.md), [C# (.NET) vs PHP](csharp-vs-php.md), [C# (.NET) vs Python](csharp-vs-python.md), [C# (.NET) vs Rust](csharp-vs-rust.md)
- **Go** (Chi 5 + Huma 2): [C# (.NET) vs Go](csharp-vs-go.md), [Go vs Java](go-vs-java.md), [Go vs Kotlin](go-vs-kotlin.md), [Go vs Node.js (TypeScript)](go-vs-nodejs.md), [Go vs PHP](go-vs-php.md), [Go vs Python](go-vs-python.md), [Go vs Rust](go-vs-rust.md)
- **Java** (Spring Boot 4.1 (Spring MVC, Tomcat)): [C# (.NET) vs Java](csharp-vs-java.md), [Go vs Java](go-vs-java.md), [Java vs Kotlin](java-vs-kotlin.md), [Java vs Node.js (TypeScript)](java-vs-nodejs.md), [Java vs PHP](java-vs-php.md), [Java vs Python](java-vs-python.md), [Java vs Rust](java-vs-rust.md)
- **Kotlin** (Spring Boot 4.1 (Spring MVC, Tomcat)): [C# (.NET) vs Kotlin](csharp-vs-kotlin.md), [Go vs Kotlin](go-vs-kotlin.md), [Java vs Kotlin](java-vs-kotlin.md), [Kotlin vs Node.js (TypeScript)](kotlin-vs-nodejs.md), [Kotlin vs PHP](kotlin-vs-php.md), [Kotlin vs Python](kotlin-vs-python.md), [Kotlin vs Rust](kotlin-vs-rust.md)
- **Node.js (TypeScript)** (NestJS 12 (Express)): [C# (.NET) vs Node.js (TypeScript)](csharp-vs-nodejs.md), [Go vs Node.js (TypeScript)](go-vs-nodejs.md), [Java vs Node.js (TypeScript)](java-vs-nodejs.md), [Kotlin vs Node.js (TypeScript)](kotlin-vs-nodejs.md), [Node.js (TypeScript) vs PHP](nodejs-vs-php.md), [Node.js (TypeScript) vs Python](nodejs-vs-python.md), [Node.js (TypeScript) vs Rust](nodejs-vs-rust.md)
- **PHP** (Symfony 8.1): [C# (.NET) vs PHP](csharp-vs-php.md), [Go vs PHP](go-vs-php.md), [Java vs PHP](java-vs-php.md), [Kotlin vs PHP](kotlin-vs-php.md), [Node.js (TypeScript) vs PHP](nodejs-vs-php.md), [PHP vs Python](php-vs-python.md), [PHP vs Rust](php-vs-rust.md)
- **Python** (FastAPI 0.163 + Pydantic 2): [C# (.NET) vs Python](csharp-vs-python.md), [Go vs Python](go-vs-python.md), [Java vs Python](java-vs-python.md), [Kotlin vs Python](kotlin-vs-python.md), [Node.js (TypeScript) vs Python](nodejs-vs-python.md), [PHP vs Python](php-vs-python.md), [Python vs Rust](python-vs-rust.md)
- **Rust** (Axum 0.8): [C# (.NET) vs Rust](csharp-vs-rust.md), [Go vs Rust](go-vs-rust.md), [Java vs Rust](java-vs-rust.md), [Kotlin vs Rust](kotlin-vs-rust.md), [Node.js (TypeScript) vs Rust](nodejs-vs-rust.md), [PHP vs Rust](php-vs-rust.md), [Python vs Rust](python-vs-rust.md)

## Pairs worth starting with

- [Java vs Kotlin](java-vs-kotlin.md): the controlled pair, same framework and runtime, only the language differs.
- [C# (.NET) vs Rust](csharp-vs-rust.md): the two 128-bit decimal types, close in-process on the main machine, very different footprints.
- [Node.js (TypeScript) vs Python](nodejs-vs-python.md): two single-process runtimes, where the faster arithmetic loses over HTTP.
- [Go vs Rust](go-vs-rust.md): two native runtimes; the decimal type explains about a third of the calculation gap.
- [PHP vs Python](php-vs-python.md): threads and a full-stack framework against one process with a fast C decimal type.

The numbers of all eight in one table: [README](../../README.md#key-results) and [results.md](../results.md). The method: [methodology.md](../methodology.md).

---

Previous: [Results](../results.md) · Next: [Two machines compared](../platforms.md) · [All documents](../README.md)
