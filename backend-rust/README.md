# Rust backend: Axum

[Polyglot Backend Benchmark](../README.md) › Rust backend of the Mortgage Lab demo API

**Rust 1.100 (edition 2024) + [Axum](https://github.com/tokio-rs/axum) 0.8 + [utoipa](https://github.com/juhaku/utoipa) 6 +
[rust_decimal](https://github.com/paupino/rust-decimal) 1.43.** The same API as the other seven backends; the shared frontend
works with it unchanged.

Nothing Rust-related is installed on the host: the toolchain lives only in Docker (the official `rust` image, native arm64
and amd64). The source stays in a normal directory.

## Run

| | Command | Where |
| --- | --- | --- |
| Production image | `make up` from the repository root | `http://localhost:8084` |
| Development (`cargo run`) | `make rust` (foreground) or `make rust-up` / `make rust-logs` | `http://localhost:8084` |
| Apply a code change | `make rust-restart` (incremental debug build, then restart) | |
| Stop the development containers | `make rust-down` (caches stay in volumes) | |
| Tests | `make test-rust` | rustfmt check, Clippy (pedantic, warnings are errors), `cargo test` |
| Export the spec | `make rust-openapi` | writes `openapi.json`; a test fails while it is out of date |

Without make, from `backend-rust/`: `docker compose up dev`, `docker compose run --rm tools cargo test`,
`docker compose --profile prod up --build prod`, `docker compose down`.

API documentation: `http://localhost:8084/docs` (Scalar), spec (OpenAPI 3.1) at `/openapi.json` and `/openapi.yaml`.

Rust has no hot reload: `make rust-restart` recompiles only what changed and restarts the server.

## Layout

| Path | Go counterpart | Contents |
| --- | --- | --- |
| `src/domain/model.rs` | `internal/mortgage/mortgage.go` | Application, program, offer (`Outcome::Available` / `Unavailable`), closed enums with wire codes |
| `src/domain/annuity.rs` | `internal/mortgage/annuity.go` | Annuity on `rust_decimal::Decimal`, rounding policy |
| `src/domain/rules.rs` | `internal/mortgage/rules.go` | `Check<T>` and `Rule` as plain functions in arrays |
| `src/domain/mortgage.rs` | `Calculate` | Programs, `calculate`, `Program::with_terms` |
| `src/store.rs` | `internal/store/programs.go` | `RwLock<Arc<Vec<Program>>>`: readers take a snapshot, updates copy on write |
| `src/api/contract.rs` | `internal/api/contract.go` | Wire types `MoneyInput`/`Money`/`Percent`, DTOs, their OpenAPI schemas, mapping |
| `src/api/validation.rs` | Huma validation | Body shape check before binding: every structural error at once |
| `src/api/problem.rs` | `problem()` | RFC 9457 errors |
| `src/api/mod.rs` | `internal/api/api.go` | Routes, `#[utoipa::path]` operations, OpenAPI document, Scalar page |
| `src/main.rs` | `cmd/server/main.go` | Start-up, graceful shutdown, `openapi` export |
| `src/bin/bench.rs` | `cmd/bench` | In-process benchmark harness |
| `tests/` | `*_test.go` | Domain, store and API tests (`rstest` cases, the router called in-process) |

The `domain` module depends only on `rust_decimal`: no Axum, serde or utoipa.

## Why Axum

Frameworks considered on 2026-11-28 (downloads from crates.io):

| Framework | Latest stable | Downloads, last 90 days | OpenAPI from code | Notes |
| --- | --- | --- | --- | --- |
| **Axum** | 0.8.9 | 182 M | utoipa, aide | Tokio team; built on `tower`/`hyper`; handlers are plain async functions with typed extractors |
| Actix Web | 4.20.0 | 14 M | utoipa | Mature and fast; its own runtime (`actix-rt`, built on Tokio) and middleware ecosystem |
| Rocket | 0.5.4 | 2.2 M | (third-party) | Ergonomic, slower release cadence |
| Salvo | 1.2.1 | 1.1 M | built in | Smaller community |
| Poem + poem-openapi | 3.1.12 | 0.9 M | built in, with validation | Closest to Huma's OpenAPI-first model; last release July 2025 |
| Loco | 1.3.1 | 0.2 M | – | Rails-like full-stack framework on Axum: more than an API needs |

Axum is the de facto standard for new Rust HTTP services: by far the most used, maintained by the Tokio team, with the
whole `tower` middleware ecosystem (timeouts, tracing, rate limits, auth) available without framework-specific glue. Its
handlers are ordinary functions whose arguments (`State`, `Path`, the body) are typed extractors, so routing stays explicit
and free of macros. [utoipa](https://github.com/juhaku/utoipa) (6.0, 26 M downloads in 90 days) generates the OpenAPI 3.1
document from the same Rust types with derive macros and works with Axum, Actix and others.

Poem was the strongest alternative because poem-openapi generates OpenAPI and validates requests from the same types, as
Huma does in Go; its much smaller community and release pace weighed against it for a reference implementation meant to be maintained for years.

## Why rust_decimal

| Library | Latest stable | Downloads, last 90 days | Representation | Fit for money |
| --- | --- | --- | --- | --- |
| **rust_decimal** | 1.43.0 | 48 M | 96-bit integer × 10^−scale, up to 28 digits, `Copy`, no allocation | operators, explicit rounding strategies, checked arithmetic, serde and database integrations (sqlx, Diesel, tokio-postgres) |
| bigdecimal | 0.4.11 | 42 M | arbitrary precision (`BigInt` + scale), allocates | exact for any size; slower; fewer rounding helpers |
| fastnum | 0.7.5 | 6.4 M | fixed-size big decimals (128–512 bits) | young (0.x) |
| `f64` | – | – | binary floating point | never for money |

`rust_decimal` is the most downloaded decimal crate for money in Rust: a 16-byte value type with the same design as .NET's
`System.Decimal`, so arithmetic is fast, allocation-free and reads like the formula. Its limit is 28 significant digits:
products that do not fit are rounded, so `(1 + r)^360` is not exact as it is with arbitrary precision in Go and Kotlin.
For the inputs tested here that error did not change a cent; the result was checked against an exact oracle on
tens of thousands of inputs with no difference (inputs constructed to lie extremely close to a half cent can round
differently, see [functional testing](../docs/functional-testing.md#differences-on-inputs-the-tests-do-not-send)) ([docs/financial-arithmetic.md](../docs/financial-arithmetic.md)). A
domain that needs more digits (compounded indices over decades, currency conversions with many places) would use
`bigdecimal`.

## Design notes

- **Rounding policy:** `round_dp_with_strategy(…, MidpointAwayFromZero)` for money and the 20-digit intermediates; the
  power is computed by squaring and never squares past the last bit, so values stay far below `Decimal::MAX`.
- **Types do the modelling:** `Outcome` is an enum (a payment or the reasons, never both), enums are closed, wire types
  are newtypes (`MoneyInput(Decimal)`, `Money(Decimal)`, `Percent(Decimal)`), an offer borrows its program (`Offer<'a>`)
  instead of copying it. Errors are values (`Result<_, Vec<FieldError>>`), not panics.
- **Strict JSON, every error at once:** serde stops at the first error, so `validation.rs` checks the JSON tree against
  the declared shape of each request (types, patterns, ranges, enums, unknown and missing fields) before binding, as the
  .NET and Kotlin backends do. Business rules run in the domain afterwards.
- **OpenAPI from code:** utoipa derives the schemas from the DTOs; the decimal strings and enums have hand-written
  schemas (pattern, description, example). utoipa keeps only a description next to a `$ref`, so the examples of such
  properties are added to the generated document in one table (`REF_EXAMPLES`).
- **Scalar** is the same pinned static page as in the other backends (no `utoipa-scalar`, which bundles its own version).
- **Production image:** a release build on `gcr.io/distroless/cc-debian13:nonroot` (glibc and libgcc only, no shell,
  non-root), pinned by digest. A static musl binary on `scratch` would be smaller, but musl's allocator is markedly slower
  under concurrent load, which would distort the benchmark.
- **Lints:** `cargo clippy` with the pedantic group, warnings as errors; `unsafe` is denied except in the benchmark's
  counting allocator.

## Things that needed attention

- utoipa marks `Option<T>` as nullable; the optional `payment` of an offer is declared as `value_type = Payment,
  required = false`, which matches the other backends' contract (absent, never `null`).
- Two binaries in one package (`mortgage-lab`, `bench`) need `default-run` for `cargo run`.
- Clippy's pedantic group flags documentation without backticks and lossy numeric casts; the harness allows the casts
  explicitly, with a reason.

## Compare with the other stacks

[C# (.NET) vs Rust](../docs/compare/csharp-vs-rust.md), [Go vs Rust](../docs/compare/go-vs-rust.md), [Java vs Rust](../docs/compare/java-vs-rust.md), [Kotlin vs Rust](../docs/compare/kotlin-vs-rust.md), [Node.js (TypeScript) vs Rust](../docs/compare/nodejs-vs-rust.md), [PHP vs Rust](../docs/compare/php-vs-rust.md), [Python vs Rust](../docs/compare/python-vs-rust.md). All numbers: [results](../docs/results.md).
