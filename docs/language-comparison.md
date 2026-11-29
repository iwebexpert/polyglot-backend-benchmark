# Languages and architecture: eight backend stacks compared as code

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Languages and architecture

The benchmarks measure what can be measured. This document compares what cannot: how each language and
framework expresses the same financial logic, how it models money and outcomes, how it validates, tests
and documents an API, and what that means over the life of a system.

> **This is an expert assessment, not a measurement.** It is based on writing and reviewing the eight
> implementations in this repository, which are small. Where a statement rests on a number, the number
> comes from [results.md](results.md). No language is objectively best; each section ends with the
> trade-off, and [the last section](#when-to-choose-which) lists situations where each stack fits.

Versions: Go 1.27 (Chi + Huma), TypeScript 6.0 on Node.js 24 (NestJS 12 + Zod 4), C# 14 on .NET 10 LTS
(ASP.NET Core Minimal APIs), Kotlin 2.4 on JDK 25 (Spring Boot 4.1, Spring MVC), Rust 1.100 (Axum 0.8,
utoipa 6, rust_decimal 1.43), Java 25 (Spring Boot 4.1, Spring MVC), PHP 8.5 (Symfony 8.1 on FrankenPHP
1.13, `BcMath\Number`), Python 3.14 (FastAPI 0.163, Pydantic 2.14, `decimal`).

## The same rule in eight languages

The eligibility rule "the down payment must be at least the program's minimum percentage of the price",
rewritten without division to stay exact:

```go
// Go
func minDownPayment(p Program, a Application) *Reason {
	if a.DownPayment.Mul(hundred).GreaterThanOrEqual(a.Price.Mul(p.MinDownPaymentPercent)) {
		return nil
	}
	required := a.Price.Mul(p.MinDownPaymentPercent).Shift(-2).RoundCeil(MoneyScale)
	return &Reason{Code: DownPaymentTooLow, Message: fmt.Sprintf("down payment must be at least %s%% of the price (%s)", …)}
}
```

```ts
// TypeScript
const minDownPayment: Rule = (p, a) => {
  if (a.downPayment.mul(100).greaterThanOrEqualTo(a.price.mul(p.minDownPaymentPercent))) return undefined;
  const required = new Dec(a.price).mul(p.minDownPaymentPercent).div(100).toDecimalPlaces(MONEY_SCALE, Dec.ROUND_CEIL);
  return { code: 'down_payment_too_low', message: `down payment must be at least ${p.minDownPaymentPercent}% of the price (${required.toFixed(MONEY_SCALE)})` };
};
```

```csharp
// C#
public static Reason? MinDownPayment(BankProgram p, Application a)
{
    if (a.DownPayment * 100 >= a.Price * p.MinDownPaymentPercent) return null;
    var required = Math.Round(a.Price * p.MinDownPaymentPercent / 100, Annuity.MoneyScale, MidpointRounding.ToPositiveInfinity);
    return new(ReasonCode.DownPaymentTooLow, $"down payment must be at least {Format.Plain(p.MinDownPaymentPercent)}% of the price ({Format.Money(required)})");
}
```

```kotlin
// Kotlin
fun minDownPayment(p: BankProgram, a: Application): Reason? {
    if (a.downPayment * HUNDRED >= a.price * p.minDownPaymentPercent) return null
    val required = (a.price * p.minDownPaymentPercent).movePointLeft(2).setScale(MONEY_SCALE, RoundingMode.CEILING)
    return Reason(ReasonCode.DOWN_PAYMENT_TOO_LOW, "down payment must be at least ${p.minDownPaymentPercent.plain()}% of the price (${required.toPlainString()})")
}
```

```rust
// Rust
pub fn min_down_payment(p: &Program, a: &Application) -> Option<Reason> {
    if a.down_payment * HUNDRED >= a.price * p.min_down_payment_percent {
        return None;
    }
    let required = (a.price * p.min_down_payment_percent / HUNDRED).round_dp_with_strategy(MONEY_SCALE, RoundingStrategy::ToPositiveInfinity);
    Some(Reason {
        code: ReasonCode::DownPaymentTooLow,
        message: format!("down payment must be at least {}% of the price ({})", plain(p.min_down_payment_percent), fixed(required, MONEY_SCALE)),
    })
}
```

```java
// Java
public static Optional<Reason> minDownPayment(BankProgram p, Application a) {
  var minimum = a.price().multiply(p.minDownPaymentPercent());
  if (a.downPayment().multiply(HUNDRED).compareTo(minimum) >= 0) return Optional.empty();
  var required = minimum.movePointLeft(2).setScale(Annuity.MONEY_SCALE, RoundingMode.CEILING);
  return Optional.of(new Reason(ReasonCode.DOWN_PAYMENT_TOO_LOW,
      "down payment must be at least " + plain(p.minDownPaymentPercent()) + "% of the price (" + required.toPlainString() + ")"));
}
```

```php
// PHP
public static function minDownPayment(Program $p, Application $a): ?Reason
{
    if ($a->downPayment->mul(100)->compare($a->price->mul($p->minDownPaymentPercent)) >= 0) {
        return null;
    }
    $product = $a->price->mul($p->minDownPaymentPercent);
    $required = $product->div(100, $product->scale + 2)->round(Annuity::MONEY_SCALE, \RoundingMode::PositiveInfinity);
    return new Reason(ReasonCode::DownPaymentTooLow, \sprintf('down payment must be at least %s%% of the price (%s)',
        Decimals::plain($p->minDownPaymentPercent), Decimals::fixed($required, Annuity::MONEY_SCALE)));
}
```

```python
# Python
def min_down_payment(p: Program, a: Application) -> Reason | None:
    if DECIMAL.multiply(a.down_payment, HUNDRED) >= DECIMAL.multiply(a.price, p.min_down_payment_percent):
        return None
    required = round_money_up(DECIMAL.divide(DECIMAL.multiply(a.price, p.min_down_payment_percent), HUNDRED))
    return Reason(ReasonCode.DOWN_PAYMENT_TOO_LOW,
                  f"down payment must be at least {plain(p.min_down_payment_percent)}% of the price ({fixed(required)})")
```

All eight keep rules as plain functions in a list (`Check<T>` for input validation, `Rule` for
eligibility): adding a rule is one function and one list entry, and each rule is unit-tested alone.
The architecture is the same in all eight: a framework-free domain, a thin HTTP layer that maps wire
types to domain types, an in-memory store.

## Comparison

| Aspect | Go | TypeScript (NestJS) | C# (.NET) | Kotlin (Spring) | Rust (Axum) | Java (Spring) | PHP (Symfony) | Python (FastAPI) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Decimal arithmetic** | library, methods only (`a.Mul(b)`), arbitrary precision | library, methods only, precision configured per clone | **built into the language**, operators, 28–29 digits, value type | JDK class, operators through Kotlin, arbitrary precision; `/` and `==` are traps | library with operators (`rust_decimal`), 28 digits, `Copy` value type; plain operators panic on overflow | JDK class, methods only (`a.multiply(b)`), arbitrary precision; `divide` needs a scale | built into PHP 8.4+ (`BcMath\Number`), methods and overloaded operators, arbitrary precision; division truncates | standard library (`decimal`, in C), operators, precision set by a `Context`; the operators use the thread-local context |
| **Nominal types for money** | defined types or struct embedding (`type Money struct{ decimal.Decimal }`), no operators | structural typing: `Money` and `Percent` are both `string` unless branded (compile time only) | `readonly record struct Money(decimal Value)`: zero-cost, distinct, can carry operators | `@JvmInline value class Money(val value: BigDecimal)`: zero-cost in most positions, distinct | newtypes `struct Money(Decimal)`: zero-cost, distinct, operators by trait implementation | records (`record Money(BigDecimal value)`): distinct, an object per value, no operators | `final readonly class` wrappers: distinct at run time and for PHPStan, an object per value | `Annotated` aliases validated by Pydantic: checked on the wire, but the same type to mypy (`NewType` would separate them) |
| **Unions / outcomes** | none: `Payment *Payment` (nil means unavailable), `[]Reason` | discriminated unions with literal types; checked at compile time only | records + nullable; no discriminated unions in C# 14; pattern matching with `switch` | `sealed interface Offer { Available, Unavailable }` with exhaustive `when` | `enum Outcome { Available(Payment), Unavailable(Vec<Reason>) }` with exhaustive `match` | `sealed interface Offer` with record cases and exhaustive pattern-matching `switch` | no sum types: one class with a nullable payment and a reasons list behind named constructors; PHPStan checks the shapes | the union `Payment \| Unavailable`, checked by mypy; `match` with `assert_never` for exhaustiveness |
| **Enums** | constants of a string type; any string converts | string literal unions (`'new_building' \| 'secondary'`) | open: any `int` converts, `Enum.IsDefined` needed | closed | closed | closed | closed (backed enums) | closed (`StrEnum`) |
| **Null safety** | zero values, `nil` pointers | `strict` mode; `undefined` vs `null` both exist | nullable reference types (warnings as errors here) | in the type system | no null: `Option<T>` | references are nullable; JSpecify annotations, checked by tools only; `Optional` for results | `?T` types, checked at run time (`strict_types`) and by PHPStan | `T \| None`, checked by mypy `--strict` only |
| **Errors** | values (`if err != nil`) | exceptions | exceptions (and `Result` patterns by choice) | exceptions; here a `Validated<T>` sealed type | values: `Result<T, E>` with `?` | exceptions; here a `Validated<T>` sealed type | exceptions | exceptions |
| **Validation of input** | struct tags (strings) checked by Huma at run time; tags cannot reference constants | Zod schemas: code, composable, shared with the browser | data annotations take `const` values; a custom pre-binding validator for "all errors at once" | Bean Validation annotations take constants; a custom pre-binding validator for strict JSON | serde stops at the first error; a custom pre-binding validator declared next to the types, using domain constants | as Kotlin: Bean Validation with constants, a custom pre-binding validator for strict JSON | a custom pre-binding shape check (all errors at once), then the Serializer binds typed DTOs; `#[MapRequestPayload]` stops reporting at type errors | Pydantic strict models report every error at once with locations; ASCII-only decimal strings and 400 for malformed JSON needed small additions |
| **Readability of the business logic** (opinion) | explicit, verbose; decimal method chains hide formulas | concise; method chains | closest to the formula: `principal * r * growth / (growth - 1)` | concise, close to the formula, careful with `BigDecimal` division | close to the formula (`principal * r * growth / (growth - Decimal::ONE)`); lifetimes and borrowing add some noise | explicit, verbose: method chains (`principal.multiply(r).multiply(growth)`); records and pattern matching keep the model short | method chains on `Number`, like Java; attributes keep DTOs and their documentation together | short code, but the explicit `Context` calls (`d.multiply(a, b)`) hide the formula that operators would show |
| **OpenAPI** | generated from types + tags (3.1); comments do not reach it | generated from Zod (3.0) | generated from types + XML doc comments (3.1) | generated from annotations by springdoc (3.1); value classes need a fix | generated by utoipa derive macros from types and doc comments (3.1); newtypes need hand-written schemas | springdoc (3.1), as Kotlin | NelmioApiDocBundle from routes, DTOs and attributes (3.1); property examples needed a fix | generated by FastAPI from the Pydantic models (3.1); error content types adjusted |
| **Integration with React** | through the generated contract | can share Zod schemas and types directly in a monorepo | through the generated contract | through the generated contract | through the generated contract | through the generated contract | through the generated contract | through the generated contract |
| **Tests** | `testing` + table tests, `-race` | Vitest, supertest | xUnit, `WebApplicationFactory` | JUnit, MockMvc, Spring test context | `cargo test`, rstest cases, the router called in-process (`tower::ServiceExt`) | JUnit, MockMvc, Spring test context | PHPUnit, `WebTestCase` (the kernel in-process), PHPStan at the highest level | pytest, FastAPI's `TestClient`, mypy `--strict`, Ruff |
| **Concurrency model** | goroutines, all cores in one process | one JavaScript thread per process | thread pool, async/await | platform threads (virtual threads available) | async tasks on Tokio's multi-threaded runtime; data races rejected at compile time | platform threads (virtual threads available) | share-nothing workers (FrankenPHP threads); shared state only through APCu or an external store | one event loop per process; the GIL runs one Python thread at a time; more cores mean more processes |
| **Release cadence** | two releases a year, Go 1 compatibility promise | Node.js LTS every year; NestJS major every 1.5–2 years | yearly; LTS every two years, 3 years of support | JDK LTS every two years; Spring Boot minor twice a year | a compiler release every 6 weeks, backward compatible; editions every 3 years; Axum still 0.x | JDK LTS every two years, feature releases every six months; Spring Boot minor twice a year | a PHP minor every year (two years of fixes, two of security); a Symfony minor every six months, LTS every two years | a Python release every October with five years of support; FastAPI is still 0.x with frequent releases |

### Decimal arithmetic

.NET is the only platform with a decimal type in the language: formulas read like the textbook, and the
type is a 16-byte value with no allocation, the fastest in the in-process benchmark. Its limit is 28–29
significant digits; for money with two decimals that is ample, but long chains of multiplications (like
`(1 + r)^360`) are rounded at every step, so the result depends on the order of operations. Rust's
`rust_decimal` follows the same design as a library, with a similar speed on the main machine (on the second machine it took about twice as long as .NET's type for one payment). Python's standard `decimal`
is written in C and bounded here to 60 digits: third in speed, with operators that use a thread-local
context, so the domain calls its own context explicitly. Go, Kotlin, Java and PHP (`BcMath\Number`, in
PHP since 8.4) offer arbitrary precision and exact powers, at the cost of allocation and big numbers;
decimal.js sits in between with a configurable precision. All eight gave the same cent on every tested
input ([financial-arithmetic.md](financial-arithmetic.md)).

**Trade-off:** convenience and speed (C#, Rust, Python's `decimal`) against unbounded exactness (Go,
Kotlin, Java, PHP); in TypeScript, Go, Java and PHP every operation is a method call, which makes
formulas harder to review.

### Type safety and modelling money

The wire layer of each backend has distinct `MoneyInput`, `Money` and `Percent` types. Kotlin value
classes, C# record structs and Rust newtypes make such types free at run time and impossible to mix up; Java
records and PHP readonly classes are just as distinct but cost an object per value; Go needs a struct or a
defined type and loses operators; TypeScript's structural typing treats every `string` as compatible unless
the type is branded, and brands exist only at compile time; Python's `Annotated` aliases are validated on
the wire by Pydantic but are the same type to mypy.

The domains, in all eight, still use the bare decimal type for amounts and rates. A production model
would go further: `Money(amount, currency)`, `AnnualRate`, `Percentage`, with operations defined only
where they make sense (a rate times money is money; money times money is not). Kotlin, C# and Rust
make that cheap; Java and PHP need a class per type and methods instead of operators; Go and TypeScript
make it verbose; Python makes it short but checks it only with a type checker.

### Outcomes as types

An offer is either available (with a payment) or not (with reasons). Kotlin's and Java's sealed
interfaces and Rust's enum with data make the impossible state unrepresentable, and the compiler checks
every `when`, `switch` or `match`. TypeScript's discriminated unions do the same at compile time, and
Python's `Payment | Unavailable` union does it in mypy. C# 14 has no discriminated unions; the code uses a
nullable `Payment` and an `Available` property. PHP has no sum types either: one class with a nullable
payment and a list of reasons, built only through two named constructors, with PHPStan checking the
shapes. Go uses a nil pointer and a slice, and the compiler checks nothing.

### Validation and the contract

Three layers exist in every backend: the JSON shape (types, required fields, patterns, ranges), the
domain rules (`price > 0`, `downPayment < price`), and the error format (RFC 9457 with locations). Huma
(Go), Zod (NestJS) and Pydantic (Python, with strict models) report every shape error at once out of the
box; Pydantic needed small additions (ASCII-only digits, 400 for malformed JSON). ASP.NET Core, Spring
(Kotlin and Java), Axum and Symfony needed a custom validator before binding (about 95, 90, 160, 145 and
130 lines of code) because their JSON readers (System.Text.Json, Jackson, serde, Symfony's Serializer)
stop at the first error or skip validation after a type error; ASP.NET Core and Jackson also have
lenient defaults. Zod is the only one whose schemas can also run in the browser.

## Developer experience

Measured values (lines of code, dependencies, build and test times, image sizes) are in
[results.md](results.md#code-dependencies-and-build). The edit-to-visible latency of the development setups was measured
once (partly automated: edit a domain message, poll the API until it changes) and is not part of
`make research`, because the eight setups differ in kind:

| | Go | NestJS | .NET | Kotlin | Rust | Java | PHP | Python |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Development loop | `go run`, restart by hand (compiles in about a second) | `nest start --watch` on the host: restart on save | `dotnet watch` in Docker: hot reload without restart | Gradle continuous build + Spring DevTools restart, in Docker | `cargo run` in Docker, restart by hand (`make rust-restart`, incremental build) | Gradle continuous build + Spring DevTools restart, in Docker | FrankenPHP worker mode with `watch`, in Docker: workers restart on save | `fastapi dev` in Docker: Uvicorn reloads on save |
| Edit-to-visible, one-off measurement | manual restart | about 1–2 s | about 0.6 s; edits to start-up code need a restart (about 7 s) | about 2–3 s | manual restart; see the rebuild time in [results.md](results.md#code-dependencies-and-build) | about 2–3 s | about 0.4 s | about 0.5 s |
| Host requirements | Go toolchain | Node.js | Docker only | Docker only | Docker only | Docker only | Docker only | Docker only |

The one-off procedure: start the development setup, append a marker to a business-rule message, poll
`POST /api/calculate` every 250 ms until the marker appears, revert, repeat three times, take the median.

## Maintenance and dependencies

| | Go | NestJS | .NET | Kotlin | Rust | Java | PHP | Python |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| What the platform provides | large standard library, HTTP server | Node.js core; frameworks from npm | the largest standard library and web framework of the eight | JDK; the web stack from the Spring ecosystem | a small standard library; HTTP, async runtime and serialization from crates | JDK; the web stack from the Spring ecosystem | a large function library (including bcmath); the server (FrankenPHP) and the framework from outside | a large standard library (including `decimal`); web framework and server from PyPI |
| Where the dependencies come from | Go modules, a handful | npm, by far the largest tree | NuGet, two packages on top of the shared framework | Maven Central, through the Spring Boot BOM | crates.io: a few direct crates, about sixty in the binary | Maven Central, through the Spring Boot BOM | Packagist via Composer: about fifty packages, mostly Symfony components | PyPI via uv: about sixty packages, most of them brought by `fastapi[standard]` |

Counts of direct dependencies and of the packages that actually ship are in
[results.md](results.md#code-dependencies-and-build); licences in [licenses.md](licenses.md). The NestJS tree is the largest by far (hundreds of npm packages with the development dependencies; 115 ship in the image)
and carries install scripts and a telemetry package pulled in by `@nestjs/swagger`; the .NET and Go
trees are the smallest. Fewer packages mean fewer updates and a smaller supply-chain surface, but the
platform itself still has to be kept current: .NET, the JDK, PHP and CPython update on their own
schedules. At the time of writing, security advisories have been published for the pinned Symfony release that do
not affect this API; the fixed release was too new for the project's two-week rule, so the advisories are
listed and ignored in `composer.json` with a reason each, to be removed with the next update
([backend-php/README.md](../backend-php/README.md)).

## Working with AI coding agents

All eight implementations, the tests, the benchmarks and these documents were written with an AI coding
agent (Claude) under human direction. Observations from that work, not a controlled experiment:

- **A strict compiler is the best feedback loop.** Go, C#, Kotlin and especially Rust rejected most
  mistakes at build time; the Rust backend compiled and passed its contract check on the first build,
  and Clippy's pedantic group caught style issues the compiler does not. With TypeScript, Zod at the API
  boundary did the same job at run time.
- **Fast-moving libraries need current documentation:** utoipa 6 (two months old) had little documentation yet for
  its manual schema API; the agent wrote against the 5.x API and let the compiler confirm it.
- **Framework defaults and "magic" cost the most time.** Each stack had silent behaviour that needed a
  test to discover: Huma's nullable arrays and `int64`, ASP.NET Core ignoring XML comments for a
  method group, Spring's lenient Jackson defaults and DevTools class loading, decimal.js's global
  configuration. Annotation-driven frameworks (Spring, NestJS) are harder to reason about from the code
  alone than explicit wiring (Go, Minimal APIs).
- **Defaults that break the contract silently** were the main work in the last three stacks: Symfony's
  `#[MapRequestPayload]` stops reporting once deserialization fails, so not every error comes back;
  PHP's share-nothing workers do not share an in-memory store, so the programs live in APCu; Pydantic's
  `pattern` accepts Unicode digits and a final newline; FastAPI splits a model into `-Input` and
  `-Output` schemas; Python's `decimal` operators use a thread-local context whose default is banker's
  rounding. Each was caught by a test or by the differential test, not by the type checker.
- **Executable acceptance criteria worked better than descriptions.** An implementation was done when
  the differential test gave the same answers as Go's (as canonical JSON) and its spec generated the same TypeScript
  types; the later implementations reached that without changes to the shared tools.
- **Docker-only toolchains made the agent's runs reproducible:** the same SDK image for every build
  and test, nothing installed on the host.
- **Mature, widely used stacks** (Spring, ASP.NET Core, Symfony, Express, Go's standard library) produced fewer
  hallucinated APIs than young or fast-moving libraries (0.x generators), where current documentation
  had to be looked up for every change.

## When to choose which

- **Go** when a small footprint and a simple toolchain matter: the smallest image in this study, low
  memory, a cold start of about 0.1 s, one static binary, fast rebuilds, a stable language.
  Accept verbose business code, no sum types and decimal arithmetic through methods.
- **TypeScript with NestJS** when one team writes frontend and backend, and validation rules should run in
  both: shared Zod schemas remove the contract layer entirely in a monorepo. Accept a large dependency tree,
  one core per process, and decimal arithmetic through methods.
- **C# with .NET** when the domain is calculation-heavy and should read like the formulas: built-in
  decimal, strong modelling with records, the fastest decimal arithmetic here (with Rust's) and the
  second-highest throughput, a small dependency tree. Accept a large platform, lenient defaults that must be turned off,
  and a custom validator for an exact error contract.
- **Kotlin with Spring Boot** when the organisation lives in the JVM ecosystem and wants expressive types
  (sealed hierarchies, value classes, null safety) with 40% less code than Java on the same stack. Accept
  the highest memory use and the slowest cold start here, longer builds than Java, Spring's conventions,
  and care with `BigDecimal`.
- **Java with Spring Boot** for the same ecosystem with the most widely known language and tooling: modern
  Java (records, sealed interfaces, pattern matching) closes much of the modelling gap, it starts and builds
  faster than Kotlin and uses less memory, with about the same throughput. Accept the most verbose code of the
  JVM pair, nullable references checked only by tools, and decimal arithmetic through methods.
- **Rust with Axum** when correctness guarantees and predictable resource use matter most: closed enums
  and exhaustive matching, no null, errors as values, no data races, no garbage collector, the highest
  throughput and the lowest memory in this study, and a 128-bit decimal with operators. Accept the
  steepest learning curve of the eight, more code and the longest compile times here, a younger web and
  OpenAPI ecosystem (Axum and utoipa are pre-1.0 or freshly 6.0), and a hand-written validator for an
  exact error contract.
- **PHP with Symfony** when the team and the hosting are PHP: typed DTOs, a mature framework with LTS
  releases, nothing to compile and fast start-up. Accept the lowest throughput and the slowest decimal
  arithmetic here, no sum types, and shared state only through APCu or an external store.
- **Python with FastAPI** when the team is Python (data, risk and pricing teams often are) and the API
  must be written quickly: typed Pydantic models that validate and document themselves, little code, a
  fast C decimal type, instant reloads. Accept one core per process (more processes for more throughput),
  types checked only by mypy, and a large dependency tree from `fastapi[standard]`.

For all eight, the API contract is the integration point with a React frontend; with any backend other
than NestJS, generate the TypeScript client from the OpenAPI document ([api-contracts.md](api-contracts.md)).

---

Previous: [Functional equivalence](functional-testing.md) · Next: [API contracts](api-contracts.md) · [All documents](README.md)
