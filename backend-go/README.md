# Go backend: Chi + Huma

[Polyglot Backend Benchmark](../README.md) › Go backend of the Mortgage Lab demo API

**Go 1.27 + [Chi](https://github.com/go-chi/chi) + [Huma v2](https://huma.rocks) + [shopspring/decimal](https://github.com/shopspring/decimal).**
This is the reference implementation: its OpenAPI document, [`openapi.yaml`](openapi.yaml), is what the
shared TypeScript contract in [`../contracts`](../contracts) is generated from.

## Run

| | Command | Where |
| --- | --- | --- |
| Production image (Docker only) | `make up` from the repository root | `http://localhost:8888` |
| Development (needs Go 1.27+) | `make go`, or `go run ./cmd/server` here | `http://localhost:8888` |
| Tests in Docker | `make test-go` | vet + tests with the race detector |
| Tests on the host | `make go-test`, or `go test -race ./...` | |
| Export the spec | `make openapi` | writes `openapi.yaml`; a test fails while it is out of date |

API documentation: `http://localhost:8888/docs` (Scalar), spec at `/openapi.json` and `/openapi.yaml`.

Go has no built-in hot reload: restart `go run` after a change (it compiles in about a second).

## Layout

| Path | Contents |
| --- | --- |
| `internal/mortgage/mortgage.go` | Application, programs, offers, `Calculate` |
| `internal/mortgage/annuity.go` | Annuity formula and the rounding policy |
| `internal/mortgage/rules.go` | `Check[T]` (input validation) and `Rule` (eligibility) as plain functions in lists |
| `internal/store/programs.go` | In-memory program store behind a `sync.RWMutex` |
| `internal/api/contract.go` | Wire types (`Money`, `MoneyInput`, `Percent` as strings), DTOs, mapping to the domain |
| `internal/api/api.go` | The three operations, RFC 9457 errors |
| `cmd/server/main.go` | Start-up, `openapi` export command |
| `cmd/bench/main.go` | In-process benchmark harness ([benchmarks/README.md](../benchmarks/README.md)) |

The domain depends only on `shopspring/decimal`; HTTP lives in `internal/api`.

## Design notes

- **Money is `shopspring/decimal`** (arbitrary precision). Only operations with an explicit precision
  are used (`DivRound`, `Round`); `Decimal.Div` depends on the mutable global `DivisionPrecision`.
  `(1 + r)^n` is computed exactly and then rounded to 20 places.
- **Huma validates the request against the generated JSON Schema** and reports every structural
  error at once in RFC 9457 format; business rules run afterwards in the domain.
- **Production image:** a static binary on `scratch`, non-root, about 11 MB. It runs with
  `-access-log=false`: the development server logs every request with chi's logger, the other
  seven backends log no requests by default, so the image does the same work as theirs.

## Things that needed attention

- Struct tags are strings: limits such as `minimum:"5"` cannot reference domain constants, so a test
  checks that the tags and the constants agree.
- Huma defaults that hurt a TypeScript client and were changed: nullable arrays, a `$schema` field in
  every response, `int` as `int64` (which becomes `BigInt` in generated Zod).
- Unknown errors would be returned to the client with `err.Error()`; they are logged and replaced by a
  generic message.
- A missing required field is reported at `location: "body"`, not `body.<field>` as in the other
  seven backends. This is the one accepted difference in the error format
  ([docs/functional-testing.md](../docs/functional-testing.md)).
- Go doc comments do not reach the OpenAPI document; descriptions live in `doc:"…"` tags.

## Compare with the other stacks

[C# (.NET) vs Go](../docs/compare/csharp-vs-go.md), [Go vs Java](../docs/compare/go-vs-java.md), [Go vs Kotlin](../docs/compare/go-vs-kotlin.md), [Go vs Node.js (TypeScript)](../docs/compare/go-vs-nodejs.md), [Go vs PHP](../docs/compare/go-vs-php.md), [Go vs Python](../docs/compare/go-vs-python.md), [Go vs Rust](../docs/compare/go-vs-rust.md). All numbers: [results](../docs/results.md).
