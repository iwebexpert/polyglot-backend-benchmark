# Node.js (TypeScript) backend: NestJS

[Polyglot Backend Benchmark](../README.md) › Node.js (TypeScript) backend of the Mortgage Lab demo API

**NestJS 12 (Express) + Zod 4 + [decimal.js](https://mikemcl.github.io/decimal.js/).** The same API
as the [Go](../backend-go), [.NET](../backend-dotnet), [Kotlin](../backend-kotlin), [Rust](../backend-rust),
[Java](../backend-java), [PHP](../backend-php) and [Python](../backend-python) backends; the
shared frontend works with it unchanged.

## Run

| | Command | Where |
| --- | --- | --- |
| Production image (Docker only) | `make up` from the repository root | `http://localhost:3000` |
| Development (needs Node.js 24+) | `make nest` (watch mode) | `http://localhost:3000` |
| Tests in Docker | `make test-nest` | type check, lint (oxlint), Vitest |
| Tests on the host | `make nest-test` | |
| Export the spec | `make nest-openapi` | writes `openapi.json`; a test fails while it is out of date |

Inside `backend-nest/`: `npm ci`, `npm run start:dev`, `npm test`, `npm run typecheck`, `npm run lint`,
`npm run build && npm run start:prod`.

API documentation: `http://localhost:3000/docs` (Scalar), spec (OpenAPI 3.0) at `/openapi.json` and `/openapi.yaml`.

## Layout

| Path | Go counterpart | Contents |
| --- | --- | --- |
| `src/mortgage/model.ts` | `internal/mortgage/mortgage.go` | Types, constants, programs, the decimal configuration |
| `src/mortgage/annuity.ts` | `internal/mortgage/annuity.go` | Annuity formula and rounding policy |
| `src/mortgage/rules.ts` | `internal/mortgage/rules.go` | `Check<T>` and `Rule` |
| `src/mortgage/calculate.ts` | `Calculate` | Offers for an application |
| `src/programs.store.ts` | `internal/store/programs.go` | In-memory store (no lock: one event loop) |
| `src/api/contract.ts` | `internal/api/contract.go` | Zod schemas: validation, OpenAPI and TS types, mapping to the domain |
| `src/api/*.controller.ts` | `internal/api/api.go` | The three operations |
| `src/api/problem.ts` | `problem()` | RFC 9457 errors with `location` |
| `src/app.ts`, `src/main.ts` | `cmd/server/main.go` | Application, docs, spec export |
| `bench/compute.ts` | `cmd/bench` | In-process benchmark harness |

The domain (`src/mortgage/`) is plain TypeScript with no NestJS imports.

## Design notes

- **One source for validation and OpenAPI.** NestJS 12 validates bodies with any Standard Schema
  (`@Body({ schema })`); `@nestjs/swagger` builds the OpenAPI document from the same Zod schemas, and
  `.meta({ id })` turns a schema into a named component. No `class-validator` or `class-transformer`.
- **Limits and enums come from domain constants** (`MIN_TERM_YEARS`, `PROPERTY_TYPES`): a Zod schema
  is code, so nothing has to be kept in sync by hand.
- **decimal.js through an isolated `Decimal.clone()`**: 60 significant digits, `ROUND_HALF_UP`,
  never the global configuration. Every operation rounds to 60 digits (see
  [docs/financial-arithmetic.md](../docs/financial-arithmetic.md)).
- **Errors in the same RFC 9457 shape as Huma's:** a pipe adds `location` (`body.price`, `path.id`), a
  filter answers `application/problem+json`, unknown errors are logged and not sent to the client.
- **Scalar** loads a pinned version from the CDN (by default the package loads the latest); the AI
  agent, telemetry and developer toolbar are disabled.

## Things that needed attention

- The default error format of NestJS is its own; the RFC 9457 shape took a pipe and a filter.
- `@nestjs/swagger` produces OpenAPI 3.0, not 3.1.
- Production dependencies pull in `swagger-ui-dist` (with `@scarf/scarf` telemetry) through
  `@nestjs/swagger`, although the UI is not served.
- One Node.js process uses one CPU core for JavaScript. Scaling to more cores means more processes
  (cluster mode or more containers); the benchmarks run one process per container
  ([docs/methodology.md](../docs/methodology.md)).

## Compare with the other stacks

[C# (.NET) vs Node.js (TypeScript)](../docs/compare/csharp-vs-nodejs.md), [Go vs Node.js (TypeScript)](../docs/compare/go-vs-nodejs.md), [Java vs Node.js (TypeScript)](../docs/compare/java-vs-nodejs.md), [Kotlin vs Node.js (TypeScript)](../docs/compare/kotlin-vs-nodejs.md), [Node.js (TypeScript) vs PHP](../docs/compare/nodejs-vs-php.md), [Node.js (TypeScript) vs Python](../docs/compare/nodejs-vs-python.md), [Node.js (TypeScript) vs Rust](../docs/compare/nodejs-vs-rust.md). All numbers: [results](../docs/results.md).
