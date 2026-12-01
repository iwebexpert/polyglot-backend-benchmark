# Java backend: Spring Boot

[Polyglot Backend Benchmark](../README.md) › Java backend of the Mortgage Lab demo API

**Java 25 (LTS) / Spring Boot 4.1 (Spring MVC) + `java.math.BigDecimal`.** The same API as the other backends; the
shared frontend works with it unchanged. It uses the same framework, build tool and runtime as the Kotlin backend, so the
Java/Kotlin pair compares the language with everything else held constant.

Nothing JVM-related is installed on the host: JDK and Gradle live only in Docker (official `gradle` and `eclipse-temurin`
images, native arm64 and amd64).

## Run

| | Command | Without make, from `backend-java/` | Where |
| --- | --- | --- | --- |
| Development with automatic restart | `make java` (foreground) or `make java-up` / `make java-logs` | `docker compose up dev` / `docker compose up -d dev` / `docker compose logs -f dev` | `http://localhost:8085` |
| Restart after `build.gradle.kts` changes | `make java-restart` | `docker compose restart dev` | |
| Stop the development containers | `make java-down` (caches stay in volumes) | `docker compose --profile prod down` | |
| Tests | `make test-java` | `docker compose run --rm -T tools gradle test` | compiler warnings, formatting, JUnit + MockMvc |
| Export the spec | `make java-openapi` | `docker compose run --rm -T tools gradle bootRun --args="openapi openapi.json" --quiet` | writes `openapi.json`; a test fails while it is out of date |
| Production image | `make java-prod` (stop the dev API first) | `docker compose --profile prod up --build prod` | `http://localhost:8085` |

API documentation: `http://localhost:8085/docs` (Scalar), spec (OpenAPI 3.1) at `/openapi.json` and `/openapi.yaml`.

`gradle test` is the whole gate: `javac -Xlint:all -Werror` (every compiler warning is an error), the
[Spotless](https://github.com/diffplug/spotless) check with google-java-format, then the tests. `gradle spotlessApply`
formats the code. Test results are in `build/test-results/test/TEST-*.xml` (one file per test class, each with
`tests="…" skipped="…" failures="…" errors="…"`).

## Editing code

1. Edit the `.java` files on the host; they are bind-mounted into the container.
2. Next to `bootRun`, the `dev` container runs `gradle classes --continuous`: Gradle recompiles, Spring Boot DevTools
   restarts the application context, and the change is visible in about 2–3 s. `application.yaml`, OpenAPI annotations and
   `/docs` are picked up the same way.
3. A compile error shows up in `make java-logs` as `/src/src/main/java/...:line: error: ...`; the server keeps running
   the previous version.
4. After a contract change: `make java-openapi && make test-java`.

## Docker

| Target | Image | Base | Contents |
| --- | --- | --- | --- |
| `dev` | `mortgage-lab/java-dev:local` | `gradle:9.9.1-jdk25-noble` (pinned by digest) | Gradle 9.9.1, Temurin JDK 25.0.5; used by the `dev` and `tools` services |
| `build` | – | same | `gradle bootJar benchJar`, Gradle's cache in a BuildKit cache mount |
| `prod` | `mortgage-lab/java:local` | `eclipse-temurin:25.0.5_8-jre-noble` | `/app/app.jar` (the Spring Boot executable jar), `java -jar app.jar`, user `app` (uid 10001) |
| `bench` | `mortgage-lab/java-bench:local` | same as `prod` | `/app/bench.jar` (harness and domain classes only), `java -jar bench.jar` |

```bash
docker build --target prod  -t mortgage-lab/java:local       backend-java
docker build --target bench -t mortgage-lab/java-bench:local backend-java
docker build --target dev   -t mortgage-lab/java-dev:local   backend-java
```

- `build/` and `.gradle/` of the `dev` and `tools` services live in Docker volumes, so both can run at the same time.
  They have separate Gradle homes: Gradle cannot share one between containers (its cross-process locks go over
  localhost).
- The Gradle version is set by the image; there is no Gradle Wrapper in the repository. The `gradle:9.9.1-jdk25-noble`
  tag pins Gradle, not the JDK (it moved to JDK 25.0.5.1 on 2026-11-20), so the digest of the 2026-11-12 build pins
  JDK 25.0.5 as well: the same JDK release as the production JRE.
- **Production** is the executable jar on the JRE image with no JVM options, exactly like the Kotlin backend: runtime
  defaults, as everywhere in this project ([methodology](../docs/methodology.md)). One JVM process; Tomcat's NIO
  connector with Spring Boot's default pool of up to 200 platform threads (virtual threads are off by default,
  `spring.threads.virtual.enabled`). No request logging (Spring Boot logs none by default). DevTools is not in the
  production jar. Spring Boot's documentation also describes
  [extracting the jar and an AOT cache](https://docs.spring.io/spring-boot/reference/packaging/efficient.html) for
  faster start-up; it is not used here, so that Java and Kotlin stay a controlled pair, and would apply to both.

## Layout

| Path (`src/main/java/mortgagelab/`) | Go counterpart | Contents |
| --- | --- | --- |
| `domain/Application.java`, `BankProgram.java`, `TermsUpdate.java`, `Payment.java`, `Reason.java`, `PropertyType.java`, `ReasonCode.java`, `Coded.java` | `internal/mortgage/mortgage.go` | Records and enums with wire codes; `BankProgram.withTerms` |
| `domain/Offer.java`, `Validated.java`, `FieldError.java` | `internal/mortgage/mortgage.go` | Sealed `Offer` (`Available` / `Unavailable`) and `Validated<T>` (`Valid` / `Invalid`) |
| `domain/Annuity.java` | `internal/mortgage/annuity.go` | Annuity on `BigDecimal`, rounding policy |
| `domain/Rules.java` | `internal/mortgage/rules.go` | `Check<T>` and `Rule` as method references in lists |
| `domain/Mortgage.java` | `Calculate` | Programs, term limits, `calculate` |
| `store/ProgramStore.java`, `store/UpdateResult.java` | `internal/store/programs.go` | `ReentrantReadWriteLock` + immutable list, sealed `UpdateResult` |
| `api/Contract.java` | `internal/api/contract.go` | Wire records `MoneyInput`/`Money`/`Percent`, DTO records, mapping |
| `api/MortgageController.java` | `internal/api/api.go` | The three endpoints |
| `api/Problem.java`, `api/ProblemHandler.java` | `problem()` | RFC 9457 body, exception handler |
| `api/RequestValidation.java` | Huma validation | Body validation before binding, all errors at once |
| `api/OpenApiConfig.java`, `api/DocsController.java` | Huma tags | OpenAPI customisation, Scalar page, YAML |
| `MortgageLabApplication.java` | `cmd/server/main.go` | Entry point, spec export |
| `src/test/java/...` | `*_test.go` | JUnit 6, `@SpringBootTest` + `MockMvcTester` |
| `src/bench/java/...` | `cmd/bench` | In-process benchmark harness (plain Java, no Spring) |

The `domain` package imports only the JDK and JSpecify's nullness annotations (which have no behaviour and are not
needed at run time: `bench.jar` contains only the domain and harness classes).

## Why Spring Boot

Frameworks considered on 2026-11-28 (latest stable release and its date from Maven Central and GitHub; stars from the
GitHub API on the same day, a rough proxy for community size: Maven Central publishes no download counts):

| Framework | Latest stable | GitHub stars | OpenAPI from code | Verdict |
| --- | --- | --- | --- | --- |
| **Spring Boot** (Spring MVC) | 4.2.0 (2026-11-19); 4.1.2 pinned | 81.9 k (`spring-projects/spring-boot`) | springdoc-openapi 3.2 (3.1) | the most widely used framework for Java services; same framework as the Kotlin backend |
| Quarkus | 4.0.1 (2026-11-25) | 16.0 k (`quarkusio/quarkus`) | SmallRye OpenAPI extension | strongest alternative: fast start-up and native images; Jakarta REST + CDI instead of Spring's model |
| Micronaut | 5.2.8 (2026-11-23) | 6.4 k (`micronaut-projects/micronaut-core`) | micronaut-openapi (compile time) | compile-time DI, small footprint; much smaller community |
| Jakarta EE 11 on Open Liberty / Payara | Jakarta EE 11.0.0 (2025-05-29); Open Liberty 26.0.0.11 (2026-11-02); Payara 7.2026.11 (2026-11-11) | 1.3 k (`OpenLiberty/open-liberty`), 0.9 k (`payara/Payara`) | MicroProfile OpenAPI | vendor-neutral standard APIs; the application-server model is more than one small service needs |
| Helidon | 27.0.2 (2026-11-17) | 3.8 k (`helidon-io/helidon`) | MicroProfile OpenAPI (Helidon MP) | Oracle's framework, SE (functional) or MP flavour; small community |
| Javalin / Dropwizard | Javalin 7.3.0 (2026-11-22); Dropwizard 5.0.2 (2026-05-31) | 8.4 k / 8.6 k | Javalin OpenAPI plugin / third-party | lightweight; validation, problem details and OpenAPI have to be assembled by hand |

Spring Boot is the most widely used framework for Java services: hiring, libraries, security reviews and operations
know it. Spring MVC brings Bean Validation, RFC 9457 support, MockMvc tests
and OpenAPI from code (springdoc) out of the box, and Spring MVC rather than WebFlux fits a short, synchronous
calculation. Using exactly the framework of the Kotlin backend makes the Java/Kotlin pair a controlled comparison of the
language: same Spring Boot line, same springdoc, same Tomcat, same JRE image and JVM settings. Quarkus was the strongest
alternative (faster start-up, native images), but it would turn the pair into a comparison of two frameworks.

## Why BigDecimal

| Library | Latest stable | GitHub stars (2026-11-28) | Representation | Fit for this calculation |
| --- | --- | --- | --- | --- |
| **`java.math.BigDecimal`** | JDK 25 | – (part of the JDK) | `BigInteger` unscaled value × 10^−scale, arbitrary precision, immutable | exact `pow`, explicit scale and `RoundingMode` per division; the type JDBC (`NUMERIC`), Jackson and Bean Validation (`@Digits`, `@DecimalMin`) use |
| JSR 354 Moneta | 1.4.5 (2025-03-22) | 375 (`JavaMoney/jsr354-ri`) | `MonetaryAmount` with a currency; `Money` wraps `BigDecimal`, `FastMoney` a `long` with 5 decimals | adds currencies and formatting, but the arithmetic is `BigDecimal` underneath (or too few digits in `FastMoney`) |
| decimal4j | 1.0.3 (2016-09-09) | 174 (`tools4j/decimal4j`) | fixed-point decimal in a `long`, scale 0–18 | allocation-free and fast, but 18 digits cannot hold the 20-digit intermediates; no release since 2016 |
| `long` cents | – | – | integer number of cents | exact for amounts; the monthly rate and `(1 + r)^n` still need a decimal type |
| `double` | – | – | IEEE 754 binary floating point | never for money |

`BigDecimal` is Java's standard money type and needs no dependency. It is the same type the Kotlin backend uses (and
the same design as Go's shopspring/decimal: an arbitrary-precision integer and a scale), so `(1 + r)^n` is computed
exactly and then rounded to 20 places, as the policy says ([financial-arithmetic.md](../docs/financial-arithmetic.md)).
Its cost is allocation: every operation returns a new object, and the exact power of a 20-place rate grows to thousands
of digits before it is rounded. A real lending system would add a currency, for which the standard API is JSR 354 (Moneta is its reference
implementation).

## Design notes

- **Rounding policy** in one place (`Annuity`): every division names its scale and `RoundingMode.HALF_UP` (half away
  from zero); multiplication and `pow` are exact; `(1 + r)^n` is rounded once to 20 places; money once to cents. The
  minimum down payment is rounded with `RoundingMode.CEILING`.
- **Idiomatic Java 25:** records for every value, sealed interfaces (`Offer`, `Validated<T>`, `UpdateResult`) consumed
  by exhaustive pattern-matching `switch` with record patterns and unnamed variables (`case Offer.Available(_, _, var
  payment)`), text blocks, `var`. Rules return `Optional`, so "no error" is not `null`. No Lombok.
- **Nullness:** every package is `@NullMarked` (JSpecify, as in Spring Framework 7); `@Nullable` marks the optional
  record components. The same marker decides what the OpenAPI document lists as required and what the request
  validator treats as optional, so the two cannot drift apart.
- **Strict JSON:** Spring Boot's Jackson defaults are lenient (numbers accepted as strings, `"20"` as a number, unknown
  fields ignored); `RequestValidation` checks the JSON tree against the request record before binding and answers 422
  with every error. Bean Validation adds the term range (`@Min`/`@Max`, which also become `minimum`/`maximum` in the
  spec) and "at least one property" (`@AssertTrue`).
- **OpenAPI** from the records (springdoc); `OpenApiConfig` writes the components that are shared with the other
  backends (`MoneyInput`, `Money`, `Percent`, `PropertyType`, `ReasonCode`) from the same definitions the code uses.
  The document is identical to the Kotlin backend's apart from the title and the word "Java".
- **Scalar** is a static page loading a pinned `@scalar/api-reference` from jsDelivr. `/openapi.yaml` is springdoc's
  YAML, served as `application/yaml` (springdoc's own endpoint answers `application/vnd.oai.openapi`).
- **Benchmark harness:** plain Java on the domain classes. `offers_parallel` uses a fixed pool of platform threads
  (`Executors.newFixedThreadPool`), the standard way to spread CPU-bound work in Java; virtual threads are for blocking
  work. Allocation per operation comes from `ThreadMXBean.getCurrentThreadAllocatedBytes`.

## Things that needed attention

- **Version cut-off:** Spring Boot 4.1.3, Gradle 9.9.2 and Temurin 25.0.5.1 were released on 2026-11-18/19, inside the
  project's two-week window, so this backend (like the Kotlin one) pins Spring Boot 4.1.2, Gradle 9.9.1 and Temurin 25.0.5+8; the
  `gradle` image is pinned by digest because its tag moved to the newer JDK.
- `BigDecimal`'s short `divide` overloads are traps: `divide(divisor)` throws for a non-terminating quotient
  (14 / 1200), `divide(divisor, mode)` keeps the dividend's scale (6 / 1200 = 0). `equals` compares the scale too
  (`2.0` is not `2.00`), so comparisons use `compareTo` and `signum()`.
- Spring 7 answers 422 with the title `Unprocessable Content` (RFC 9110); the other backends say `Unprocessable Entity`,
  so the title is set explicitly.
- `@Size` on a `@PathVariable` makes Spring MVC answer 400 (`HandlerMethodValidationException`); it is mapped to 422
  with `location: "path.id"`.
- An empty request body raises `HttpMessageNotReadableException`, which is not an `ErrorResponse`: a catch-all
  exception handler turns it into a 500. It is mapped to 400 `malformed JSON`.
- springdoc reads classes through swagger-core, which still uses Jackson 2 and sees the wire records as objects with a
  `value` property; the customizer points those properties at the shared components. Swagger annotations on record
  components land on the accessor (they do not target record components), and JSpecify's `@Nullable` is a type-use
  annotation, read with `RecordComponent.getAnnotatedType()`.
- `Map.of` iterates in an order that changes from one JVM run to the next, which reordered the exported spec; the wire
  formats are a `SequencedMap`.
- Bean Validation on records: constraints on record components land on the fields, so `validateValue` works per
  property and no violation is reported twice; `hasChanges()` counts as a getter (Hibernate Validator accepts the
  `has` prefix), which is how `@AssertTrue` reaches it.
- With `-Xlint:all -Werror`, swagger's fluent `Schema` builders (they return raw types) are replaced by setters, and the
  exception class declares a `serialVersionUID` and transient fields.
- google-java-format 1.37.0 fails under Spotless 8.11 (`NoSuchMethodError` on `JavaFormatterOptions.Style`); 2.0.0,
  Spotless's default, works.
- With a 1 GiB memory limit the JVM chooses the Serial garbage collector (its ergonomics need at least 2 CPUs and
  1792 MB for G1), as for the Kotlin backend. The benchmarks keep this default; see
  [docs/methodology.md](../docs/methodology.md).
- springdoc logs a warning at start-up that `/openapi.json` is enabled in production: here the document is part of the
  contract, as in every backend.

## Compare with the other stacks

[C# (.NET) vs Java](../docs/compare/csharp-vs-java.md), [Go vs Java](../docs/compare/go-vs-java.md), [Java vs Kotlin](../docs/compare/java-vs-kotlin.md), [Java vs Node.js (TypeScript)](../docs/compare/java-vs-nodejs.md), [Java vs PHP](../docs/compare/java-vs-php.md), [Java vs Python](../docs/compare/java-vs-python.md), [Java vs Rust](../docs/compare/java-vs-rust.md). All numbers: [results](../docs/results.md).
