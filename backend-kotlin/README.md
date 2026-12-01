# Kotlin backend: Spring Boot

[Polyglot Backend Benchmark](../README.md) › Kotlin backend of the Mortgage Lab demo API

**Kotlin 2.4 / JDK 25 / Spring Boot 4.1 (Spring MVC) + `java.math.BigDecimal`.** The same API as the
other seven backends; the shared frontend works with it unchanged.

Nothing JVM-related is installed on the host: JDK, Kotlin and Gradle live only in Docker (official
`gradle` and `eclipse-temurin` images, native arm64 and amd64).

## Run

| | Command | Where |
| --- | --- | --- |
| Production image | `make up` from the repository root | `http://localhost:8083` |
| Development with automatic restart | `make kotlin` (foreground) or `make kotlin-up` / `make kotlin-logs` | `http://localhost:8083` |
| Restart after `build.gradle.kts` changes | `make kotlin-restart` | |
| Stop the development containers | `make kotlin-down` (caches stay in volumes) | |
| Tests | `make test-kotlin` | JUnit + MockMvc, in a container |
| Export the spec | `make kotlin-openapi` | writes `openapi.json`; a test fails while it is out of date |

Without make, from `backend-kotlin/`: `docker compose up dev`, `docker compose run --rm tools gradle test`,
`docker compose --profile prod up --build prod`, `docker compose --profile prod down`.

API documentation: `http://localhost:8083/docs` (Scalar), spec (OpenAPI 3.1) at `/openapi.json` and `/openapi.yaml`.

## Editing code

1. Edit the `.kt` files on the host; they are bind-mounted into the container.
2. Next to `bootRun`, the `dev` container runs `gradle classes --continuous`: Gradle recompiles, Spring
   Boot DevTools restarts the application context, and the change is visible in about 2–3 s.
   `application.yaml`, OpenAPI annotations and `/docs` are picked up the same way.
3. A compile error shows up in `make kotlin-logs` as `e: file:///src/...:line:column`; the server keeps
   running the previous version.
4. After a contract change: `make kotlin-openapi && make test-kotlin`.

## Docker

- **`dev` and `tools`** use `gradle:9.9.1-jdk25-noble` pinned by digest (Gradle 9.9.1, Temurin 25.0.5+8). `build/`, `.gradle/`
  and `.kotlin/` live in Docker volumes. The two services have separate Gradle homes: Gradle cannot
  share one between containers (its cross-process locks go over localhost).
- The Gradle version is set by the image tag; there is no Gradle Wrapper in the repository.
- **`prod`** is a multi-stage build: `bootJar` on the Gradle image, run on
  `eclipse-temurin:25.0.5_8-jre-noble` (JRE only, non-root). DevTools is not in the production jar.

## Layout

| Path (`src/main/kotlin/mortgagelab/`) | Go counterpart | Contents |
| --- | --- | --- |
| `domain/Model.kt` | `internal/mortgage/mortgage.go` | Data classes, enums with wire codes, sealed `Offer` and `Validated<T>` |
| `domain/Annuity.kt` | `internal/mortgage/annuity.go` | Annuity on `BigDecimal`, rounding policy |
| `domain/Rules.kt` | `internal/mortgage/rules.go` | `Check<T>`, `Rule`, validation and eligibility |
| `domain/Mortgage.kt` | `Calculate` | Programs, `calculate`, `withTerms` |
| `store/ProgramStore.kt` | `internal/store/programs.go` | `ReentrantReadWriteLock` + immutable list, sealed `UpdateResult` |
| `api/Contract.kt` | `internal/api/contract.go` | Value classes `MoneyInput`/`Money`/`Percent`, DTOs, mapping |
| `api/MortgageController.kt` | `internal/api/api.go` | The three endpoints |
| `api/Problems.kt` | `problem()` | RFC 9457, exception handler |
| `api/RequestValidation.kt` | Huma validation | Body validation before binding, all errors at once |
| `api/OpenApiConfig.kt` | Huma tags | OpenAPI customisation, Scalar page |
| `MortgageLabApplication.kt` | `cmd/server/main.go` | Entry point, Jackson module, spec export |
| `src/test/kotlin/...` | `*_test.go` | JUnit, `@SpringBootTest` + MockMvc |
| `src/bench/kotlin/...` | `cmd/bench` | In-process benchmark harness (plain Kotlin, no Spring) |

The `domain` package imports only `java.math` and the Kotlin standard library.

## Design notes

- **Spring Boot, not Ktor:** the most widely used JVM framework, with Bean Validation, RFC 9457
  support, MockMvc tests and OpenAPI from code (springdoc) out of the box.
- **Spring MVC, not WebFlux:** the calculation is synchronous and short.
- **Money is `java.math.BigDecimal`** (arbitrary precision, like shopspring/decimal in Go): every
  division names its scale and `RoundingMode.HALF_UP` (half away from zero); `(1 + r)^n` is exact and
  then rounded to 20 places. On the wire money is a string through value classes.
- **Idiomatic Kotlin:** `sealed interface Offer` (`Available` with a payment, `Unavailable` with
  reasons), `Validated<T>` for errors, exhaustive `when` without `else`, immutable data classes.
- **Strict JSON:** Spring Boot's Jackson defaults are lenient (numbers accepted as strings, `"20"` as
  a number, unknown fields ignored); `RequestValidation` checks the JSON tree against the Kotlin
  constructor before binding and answers 422 with every error.
- **Scalar** is a static page loading a pinned `@scalar/api-reference` from jsDelivr; the official
  `scalar-webmvc` integration is still 0.x.

## Things that needed attention

- `BigDecimal`'s `/` operator keeps the dividend's scale (`6 / 1200 = 0`); it is never used.
  `==` compares the scale too (`2.0 != 2.00`), so comparisons use `compareTo` and `signum()`.
- springdoc reads classes through swagger-core, which still uses Jackson 2: without
  `com.fasterxml.jackson.module:jackson-module-kotlin`, value-class properties get mangled names
  (`price-aQUfhRU`) and type `number`.
- Spring 7 answers 422 with the title `Unprocessable Content` (RFC 9110); the other backends say
  `Unprocessable Entity`, so the title is set explicitly.
- `@Size` on a `@PathVariable` makes Spring MVC answer 400; it is mapped to 422 with `location: "path.id"`.
- DevTools and jackson-module-kotlin: Spring Boot discovers Jackson modules with a class loader that
  DevTools does not reload, and after the first hot restart every request failed with a `LinkageError`
  on a value class. The module is registered as a bean instead, and `META-INF/spring-devtools.properties`
  reloads its jar with the application.
- With a 1 GiB memory limit the JVM chooses the Serial garbage collector (its ergonomics need at least
  2 CPUs and 1792 MB for G1). The benchmarks keep this default; see [docs/methodology.md](../docs/methodology.md).

## Compare with the other stacks

[C# (.NET) vs Kotlin](../docs/compare/csharp-vs-kotlin.md), [Go vs Kotlin](../docs/compare/go-vs-kotlin.md), [Java vs Kotlin](../docs/compare/java-vs-kotlin.md), [Kotlin vs Node.js (TypeScript)](../docs/compare/kotlin-vs-nodejs.md), [Kotlin vs PHP](../docs/compare/kotlin-vs-php.md), [Kotlin vs Python](../docs/compare/kotlin-vs-python.md), [Kotlin vs Rust](../docs/compare/kotlin-vs-rust.md). All numbers: [results](../docs/results.md).
