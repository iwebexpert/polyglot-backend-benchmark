# C# (.NET) backend: ASP.NET Core Minimal APIs

[Polyglot Backend Benchmark](../README.md) › C# (.NET) backend of the Mortgage Lab demo API

**C# 14 / .NET 10 LTS / ASP.NET Core Minimal APIs + `System.Decimal`.** The same API as the other
seven backends; the shared frontend works with it unchanged.

Nothing .NET-related is installed on the host: the SDK and the runtime live only in Docker (official
Microsoft images, native arm64 and amd64). The source stays in a normal directory.

## Run

| | Command | Where |
| --- | --- | --- |
| Production image | `make up` from the repository root | `http://localhost:8082` |
| Development with hot reload | `make dotnet` (foreground) or `make dotnet-up` / `make dotnet-logs` | `http://localhost:8082` |
| Restart after start-up code changes | `make dotnet-restart` | |
| Stop the development containers | `make dotnet-down` (caches stay in volumes) | |
| Tests | `make test-dotnet` | xUnit v3, in a container |
| Export the spec | `make dotnet-openapi` | writes `openapi.json`; a test fails while it is out of date |

Without make, from `backend-dotnet/`: `docker compose up dev`, `docker compose run --rm tools dotnet test`,
`docker compose --profile prod up --build prod`, `docker compose down`.

API documentation: `http://localhost:8082/docs` (Scalar), spec (OpenAPI 3.1) at `/openapi.json` and `/openapi.yaml`.

## Editing code

1. Edit the `.cs` files on the host; they are bind-mounted into the container.
2. `dotnet watch` applies the change to the running process (hot reload). It does not re-run code
   that runs once at start-up (`Program.cs`, route registration, OpenAPI configuration): run
   `make dotnet-restart` after such edits.
3. After a contract change: `make dotnet-openapi && make test-dotnet`.

## Docker

- **`dev` and `tools`** use `mcr.microsoft.com/dotnet/sdk:10.0.404`. `bin/obj` go to Docker volumes
  (`UseArtifactsOutput` → `artifacts/`), so builds do not run through the bind mount and do not litter
  the tree. `dev` and `tools` have separate volumes, so tests can run next to `dotnet watch`.
  `DOTNET_USE_POLLING_FILE_WATCHER` is set because file events from macOS bind mounts are unreliable.
- **`prod`** is a multi-stage build: SDK for the build, `aspnet:10.0.15-noble-chiseled` at run time
  (no shell, no package manager, non-root).

## Layout

| Path | Go counterpart | Contents |
| --- | --- | --- |
| `src/MortgageLab.Domain/Model.cs` | `internal/mortgage/mortgage.go` | Records, enums, wire codes of enums |
| `src/MortgageLab.Domain/Annuity.cs` | `internal/mortgage/annuity.go` | Annuity on `System.Decimal`, rounding policy |
| `src/MortgageLab.Domain/Rules.cs` | `internal/mortgage/rules.go` | `Check<T>`, `Rule`, validation and eligibility |
| `src/MortgageLab.Domain/Mortgage.cs` | `Calculate` | Programs, calculation, `WithTerms` |
| `src/MortgageLab.Api/ProgramStore.cs` | `internal/store/programs.go` | In-memory store: `Lock` + immutable array |
| `src/MortgageLab.Api/Contract.cs` | `internal/api/contract.go` | Wire types `Money`/`MoneyInput`/`Percent`, DTOs, mapping |
| `src/MortgageLab.Api/Endpoints.cs` | `internal/api/api.go` | The three Minimal API endpoints |
| `src/MortgageLab.Api/Problems.cs` | `problem()` | RFC 9457, exception handler, request body validator |
| `src/MortgageLab.Api/OpenApi.cs` | Huma tags | OpenAPI document configuration |
| `src/MortgageLab.Api/Program.cs` | `cmd/server/main.go` | DI, JSON options, middleware, Scalar, spec export |
| `tests/MortgageLab.Tests/*` | `*_test.go` | xUnit v3, `WebApplicationFactory` |
| `bench/MortgageLab.Bench/` | `cmd/bench` | In-process benchmark harness |

The domain project does not reference ASP.NET Core: the project boundary enforces the separation.

## Design notes

- **Minimal APIs, not controllers:** a handler is a plain static function, as in Huma and NestJS.
- **Money is the built-in `System.Decimal`:** a 96-bit decimal floating point type with 28–29
  significant digits, explicit `MidpointRounding.AwayFromZero`, intermediate values at 20 places. The
  power is computed by squaring (`Math.Pow` exists only for `double`). On the wire money is a string
  through `Money`, `MoneyInput` and `Percent` (`readonly record struct` + one generic converter).
- **Strict JSON:** ASP.NET Core's web defaults are lenient (`"20"` accepted as a number,
  case-insensitive names); `Program.cs` turns them off.
- **All errors at once:** System.Text.Json stops at the first error and the built-in validation
  answers 400 with a dictionary. To return 422 with every error, as Go and NestJS do, the body is
  validated before binding by a generic validator over the C# type's metadata (`JsonTypeInfo`, data
  annotations, `IValidatableObject`), about 95 lines, no packages.
- **OpenAPI from code:** descriptions and examples come from XML doc comments (`<summary>`,
  `<example>`); a schema transformer turns decimal strings into named components.

## Things that needed attention

- XML doc comments reach OpenAPI only if `AddOpenApi` is called with a lambda (not a method group) and
  only for public methods; otherwise nothing happens, silently.
- Enums are open: any `int` converts to an enum, so `Enum.IsDefined` is needed and a `switch` over an
  enum needs a default branch.
- Name clashes: `ValidationException` exists in data annotations; `Program` is the entry point, so the
  domain type is `BankProgram`; the `Dto` suffix is removed from OpenAPI names by a transformer.
- Without the C# extension, VS Code offers no completion or navigation; the compiler and the tests in
  the container are the feedback loop.
- Tiered compilation needs a warm-up under load before the hot code is optimised, much longer when
  the process has a single CPU; the benchmark warms every backend up for 90 s and records a warm-up curve
  (.NET at 1 vCPU: 83% of its final throughput after 30 s of load, 97–98% from 40 s on;
  [docs/methodology.md](../docs/methodology.md#warm-up)).

## Compare with the other stacks

[C# (.NET) vs Go](../docs/compare/csharp-vs-go.md), [C# (.NET) vs Java](../docs/compare/csharp-vs-java.md), [C# (.NET) vs Kotlin](../docs/compare/csharp-vs-kotlin.md), [C# (.NET) vs Node.js (TypeScript)](../docs/compare/csharp-vs-nodejs.md), [C# (.NET) vs PHP](../docs/compare/csharp-vs-php.md), [C# (.NET) vs Python](../docs/compare/csharp-vs-python.md), [C# (.NET) vs Rust](../docs/compare/csharp-vs-rust.md). All numbers: [results](../docs/results.md).
