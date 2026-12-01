# Python backend: FastAPI

[Polyglot Backend Benchmark](../README.md) › Python backend of the Mortgage Lab demo API

**Python 3.14 (CPython) + [FastAPI](https://fastapi.tiangolo.com) 0.163 + [Pydantic](https://docs.pydantic.dev) 2.14 +
[Uvicorn](https://uvicorn.dev) 0.54 (uvloop, httptools) + the standard library's `decimal`.** The same API as the other
backends; the shared frontend works with it unchanged.

Nothing Python-related is installed on the host: Python and [uv](https://docs.astral.sh/uv/) live only in Docker (the official
`python` and `ghcr.io/astral-sh/uv` images, native arm64 and amd64). The source stays in a normal directory; the virtual
environments and caches live in Docker volumes.

## Run

| | Command | Where |
| --- | --- | --- |
| Production image | `make up` from the repository root, or `make python-prod` | `http://localhost:8087` |
| Development (`fastapi dev`, auto-reload) | `make python` (foreground) or `make python-up` / `make python-logs` | `http://localhost:8087` |
| Restart the development server | `make python-restart` (rarely needed: a saved file reloads the server) | |
| Stop the development containers | `make python-down` (volumes stay) | |
| Tests | `make test-python` | Ruff format check, Ruff lint, mypy `--strict`, pytest |
| Export the spec | `make python-openapi` | writes `openapi.json`; a test fails while it is out of date |

Without make, from `backend-python/`:

| Task | Command |
| --- | --- |
| Development server | `docker compose up dev` (`-d` for the background, `docker compose logs -f dev`, `docker compose restart dev`) |
| Tests and static checks | `docker compose run --rm tools` |
| One tool | `docker compose run --rm tools pytest -k calculate`, `… tools mypy`, `… tools ruff format` |
| Export the spec | `docker compose run --rm tools python -m mortgage_lab openapi openapi.json` |
| Update `uv.lock` | `docker compose run --rm --entrypoint uv tools lock` |
| Production image | `docker compose --profile prod up --build prod` |
| Stop | `docker compose --profile prod down` |

The test command prints pytest's summary as its last line, for example `=========== 103 passed in 0.43s ===========`
(`(\d+) passed`, and `(\d+) failed` when something fails).

API documentation: `http://localhost:8087/docs` (Scalar), spec (OpenAPI 3.1) at `/openapi.json` and `/openapi.yaml`.

## Docker

| Stage | Image | Contents |
| --- | --- | --- |
| `dev` | `mortgage-lab/python-dev:local` | `python:3.14.10-slim-trixie` + uv 0.13.8; source, virtual environment (`/venv`) and caches mounted by `compose.yaml` |
| `build` | (intermediate) | `uv sync --locked --no-dev --no-editable` into `/app/.venv`: the locked dependencies, then the application installed as a package, bytecode compiled ahead of time ([uv's Docker guide](https://docs.astral.sh/uv/guides/integration/docker/)); cache mounts keep uv's cache between builds |
| `prod` | `mortgage-lab/python:local` | `python:3.14.10-slim-trixie` + `/app/.venv`, user `app` (uid 10001), `fastapi run --entrypoint mortgage_lab.main:app --host 0.0.0.0 --port 8080` |
| `bench` | `mortgage-lab/python-bench:local` | the same runtime as `prod` + `bench/compute.py` as the entry point (reads stdin) |

`docker build --target prod -t mortgage-lab/python:local backend-python` builds the production image,
`--target bench -t mortgage-lab/python-bench:local` the benchmark harness.

## Layout

| Path | Go counterpart | Contents |
| --- | --- | --- |
| `src/mortgage_lab/domain/model.py` | `internal/mortgage/mortgage.go` | Application, program, offer (`outcome: Payment \| Unavailable`), closed `StrEnum`s with wire codes, `InvalidInput` |
| `src/mortgage_lab/domain/annuity.py` | `internal/mortgage/annuity.go` | Annuity on `decimal.Decimal` in a dedicated `decimal.Context`, rounding policy |
| `src/mortgage_lab/domain/rules.py` | `internal/mortgage/rules.go` | `Check[T]` and `Rule` as plain functions in tuples |
| `src/mortgage_lab/domain/mortgage.py` | `Calculate` | Default programs, `calculate`, `with_terms` |
| `src/mortgage_lab/store.py` | `internal/store/programs.go` | An immutable tuple snapshot, replaced on update (copy on write) |
| `src/mortgage_lab/api/contract.py` | `internal/api/contract.go` | Wire types `MoneyInput`/`Money`/`Percent`, strict Pydantic models, mapping |
| `src/mortgage_lab/api/problem.py` | `problem()` | RFC 9457 errors |
| `src/mortgage_lab/api/routes.py` | `internal/api/api.go` | The three operations, the store dependency, strict JSON parsing |
| `src/mortgage_lab/api/app.py` | `api.New` | Application factory, error handlers, OpenAPI document, Scalar page |
| `src/mortgage_lab/main.py` | `cmd/server/main.go` | The application object `fastapi run` and `fastapi dev` serve |
| `src/mortgage_lab/__main__.py` | `openapi` command | `python -m mortgage_lab openapi [file]` |
| `bench/compute.py` | `cmd/bench` | In-process benchmark harness |
| `tests/` | `*_test.go` | Domain, store and API tests (pytest, FastAPI's `TestClient`) |

The `domain` package uses only the standard library (`dataclasses`, `decimal`, `enum`): no FastAPI or Pydantic.

## Why FastAPI

Frameworks considered on 2026-11-28 (latest release on or before 2026-11-14; downloads of the last 30 days from
[pypistats.org](https://pypistats.org), stars from GitHub, both read on 2026-11-28; usage from the
[Python Developers Survey 2024](https://lp.jetbrains.com/python-developers-survey-2024/) by the PSF and JetBrains, conducted
in October–November 2024, the latest published edition):

| Framework | Latest stable | PyPI downloads, 30 days | GitHub stars | Survey: use it | OpenAPI from code | Verdict |
| --- | --- | ---: | ---: | ---: | --- | --- |
| **FastAPI** | 0.163.0 (2026-11-14) | 560 M | 105.0 k | 38% | built in (3.1), from Pydantic models | typed models, every validation error at once, OpenAPI 3.1 from the same code |
| Django + Django REST Framework | Django 6.1.3 (2026-11-03), DRF 3.18.3 (2026-10-06) | 52 M + 30 M | 91.7 k + 30.3 k | 35% (Django), 20% (DRF) | add-on: drf-spectacular 0.30.0 | the standard for full-stack sites with ORM and admin; for a JSON API it brings a whole web framework, and OpenAPI comes from an add-on |
| Django Ninja | 1.8.0 (2026-11-08) | 5.3 M | 9.3 k | not listed | built in, from Pydantic models | FastAPI's design on top of Django: the right choice inside an existing Django project |
| Litestar | 2.25.0 (2026-10-18) | 1.8 M | 8.6 k | not listed | built in (3.1) | technically close to FastAPI (msgspec or Pydantic, OpenAPI 3.1), with a much smaller community |
| Flask | 3.1.3 (2026-02-19) | 198 M | 75.2 k | 34% | add-ons (flask-smorest, flask-openapi3) | minimal WSGI core: validation, schemas and OpenAPI all come from extensions |

Download counts include CI runs and transitive installs (FastAPI is a dependency of many AI and data tools), so they
overstate direct use; the survey and the stars point the same way.

FastAPI is the most used Python web framework in the latest PSF/JetBrains survey and the de facto standard for new JSON APIs.
It fits this project's contract directly: request and response bodies are typed Pydantic models, Pydantic reports every
structural error of a body in one pass (types, patterns, ranges, enums, missing and unknown fields), and the OpenAPI 3.1
document is generated from the same models and route declarations, with no second description to keep in sync. Handlers
are plain (async) functions with typed parameters, so the code reads like the other backends' handlers. Django Ninja was
the strongest alternative with the same model-first design, but it needs Django underneath; Litestar is comparable on
paper but has a fraction of the users and contributors.

## Why decimal

| Option | Version | Representation | Fit for money |
| --- | --- | --- | --- |
| **`decimal`** (standard library) | Python 3.14.10, libmpdec 2.5.1 | decimal floating point of any precision, implemented in C; precision, rounding mode and traps belong to a `Context` | exact decimal fractions, every rounding mode (`ROUND_HALF_UP`, `ROUND_CEILING`), explicit `quantize`; no dependency |
| `fractions.Fraction` (standard library) | Python 3.14.10 | exact rational numbers (integer numerator and denominator) | exact, but `(1 + r)^360` has numerators and denominators of thousands of digits, and rounding to cents must be written by hand; the tests' reference values were computed with it |
| py-moneyed (+ Babel) | 3.0 (2022-11-27), Babel 2.18.0 (2026-02-01) | `Money`: a `Decimal` amount with a currency; Babel formats it per locale | adds currencies and formatting, not arithmetic: operators run in `decimal`'s thread-local context; no release since 2022; 1.4 M downloads in 30 days |
| `float` | built in | IEEE 754 binary64 | never for money: 0.1 has no exact binary representation |

`decimal` is Python's money type: exact decimal arithmetic in C (libmpdec) in the standard library, with the rounding modes
financial code needs. Its one trap is the implicit context: the operators `+ - * /` round to the thread-local (in asyncio:
context-variable) default context, which any library can change. The domain therefore never uses it: every operation is a
method of a dedicated context (`DECIMAL = Context(prec=60, rounding=ROUND_HALF_UP, traps=[…])`, 60 significant digits as
decimal.js in the NestJS backend) and every rounding step is an explicit `quantize` with its rounding mode. A production
system that also needs currencies would wrap the same `Decimal` in its own `Money` type rather than adopt py-moneyed.

## Design notes

- **Rounding policy** (`domain/annuity.py`): the monthly rate and `(1 + r)^n` are quantized to 20 places, money once to cents
  half away from zero (`ROUND_HALF_UP`), the minimum down payment up to the next cent (`ROUND_CEILING`). `Context.power`
  with an integer exponent works at 60 significant digits; the result matched the exact oracle on every offer checked.
- **Types do the modelling:** frozen, slotted dataclasses; `Offer.outcome` is `Payment | Unavailable` (a payment or the
  reasons, never both), read with `match`; enums are closed `StrEnum`s whose values are the wire codes. Business-rule
  violations raise `InvalidInput` with every error at once, the Python idiom for a failed operation.
- **Strict wire contract:** every model is `strict=True` and `extra="forbid"` (camelCase aliases through `to_camel`), so
  `"20"` is not an integer, `20` is not a string, `true` is not a number and unknown fields are errors. The decimal strings
  are named type aliases (`type MoneyInput = Annotated[Decimal, …]`, PEP 695), which Pydantic turns into the named components
  `MoneyInput`, `Money` and `Percent`. Optional PATCH fields use Pydantic's `MISSING` sentinel: absent is allowed, `null` is
  an error, and the schema shows neither `null` nor a default.
- **Two validation stages, one error format:** FastAPI validates the body with Pydantic and raises `RequestValidationError`
  with every structural error; the app maps each error's `loc` (`("body", "downPayment")`, `("path", "id")`) to an RFC 9457
  location. Only a valid body reaches the handler, which runs the domain rules. JSON syntax errors are a 400.
- **OpenAPI from code:** FastAPI's generator with `separate_input_output_schemas=False` (one component per type, no
  `-Input`/`-Output` names). The app adds two corrections to the generated document: error responses are declared as
  `application/problem+json`, and the path parameter loses the title FastAPI derives from its name. Model and property titles
  are removed in the models' `json_schema_extra`. Swagger UI and ReDoc are off; `/docs` is the same pinned Scalar page as in
  the other backends, `/openapi.yaml` is PyYAML's rendering of the same document.
- **Production server:** `fastapi run` (Uvicorn, which picks uvloop and httptools when they are installed) with one process
  per container, as [FastAPI's container guide](https://fastapi.tiangolo.com/deployment/docker/#one-process-per-container)
  recommends: replication means more containers, the rule this project also applies to NestJS's single Node.js process. One
  Python process runs application code on one core at a time (the global interpreter lock), whatever the container's CPU
  limit. `ACCESS_LOG=false` in the production image turns off Uvicorn's request log, the only change for fairness (the other
  backends log no requests). FastAPI's native OpenTelemetry stays inactive: no provider is configured and
  `FASTAPI_OTEL_AUTO_CONFIGURE` is not set.
- **`async def` handlers:** they do no I/O, and FastAPI's documentation says to use `async def` for code that does not wait
  for anything ([Concurrency and async / await](https://fastapi.tiangolo.com/async/#in-a-hurry)); plain `def` handlers would be
  sent to a thread pool. The store dependency is `async` for the same reason.
- **Store without a lock:** all requests run on one event loop in one thread, and `update_terms` contains no `await`, so a
  read-check-replace cannot interleave with another request. A thread pool or a free-threaded build would need a
  `threading.Lock` there (noted in `store.py`). A test runs 200 concurrent PATCH-and-read sequences through the app.
- **Benchmark harness:** the same protocol as the other backends; `offers_parallel` runs in a
  `concurrent.futures.ProcessPoolExecutor` with one process per requested thread (CPython's standard way to use several cores
  for CPU-bound Python code). Every worker parses the input once; all of them are started, and waiting on a barrier, before
  the warm-up. `allocBytesPerOp` is `null`: CPython has no counter of allocated bytes (tracemalloc reports live and peak
  memory only), as V8 has none for NestJS.
- **Static checks:** Ruff (lint with pyflakes, pycodestyle, isort, bugbear, pyupgrade, pylint and FastAPI rules; format
  check) and mypy `--strict` over the application, the tests and the harness.
- **Versions:** `[tool.uv] exclude-newer` keeps every resolved package at a release from before 2026-11-15; `uv.lock` pins
  the whole tree, and every build runs `uv sync --locked`.

## Things that needed attention

- **Python 3.15 was not possible yet:** PyYAML, which `uvicorn[standard]` needs, published Python 3.15 wheels only on
  2026-11-20 (6.0.4); the backend uses Python 3.14.10.
- **FastAPI validates the parsed JSON in Pydantic's Python mode** (`json.loads`, then `validate_python`), where a strict enum
  accepts only enum members, never their string values. The enums are therefore validated by a small plain validator that
  accepts exactly the codes; it also keeps the domain enum out of the OpenAPI document, where its name collided with the
  component and produced `mortgage_lab__api__contract__PropertyType`.
- **Pydantic's `pattern` is not ASCII:** `\d` matches every Unicode digit (Arabic-Indic digits included), and with Python's
  regular expressions `$` also matches before a final newline. The decimal strings are checked by a small ASCII parser, as in
  the Rust backend; the schema still shows the shared pattern.
- **Python's JSON parser accepts `NaN`, `Infinity` and `-Infinity`.** A route class (FastAPI's documented way to customise
  the request) parses bodies with `parse_constant` rejecting them, so they are a 400 like any other malformed JSON.
- **Additional responses are documented under the route's media type:** FastAPI puts an error model declared in
  `responses=` under `application/json`; `MortgageLabApi.openapi()` moves it to `application/problem+json`.
- **`fastapi run` has no access-log option;** `main.py` does what Uvicorn's `--no-access-log` does (no handlers on the
  `uvicorn.access` logger) when `ACCESS_LOG=false`.
- **422's reason phrase:** Python's `http.HTTPStatus` says "Unprocessable Content" (RFC 9110); the problem title stays
  "Unprocessable Entity", as in every other backend.
- **FastAPI's generated document writes integer bounds as floats** (`"minimum": 5.0`): its OpenAPI model types them as numbers.
  They are equal as JSON numbers, and the generated TypeScript types and Zod schemas do not change.
- **`fastapi[standard]` is large:** with FastAPI 0.163 it ships 59 third-party packages, among them the OpenTelemetry SDK and
  exporters, httpx and httpx2, and fastapi-cloud-cli with the Sentry SDK. The extra `standard-no-fastapi-cloud-cli` would
  leave out the FastAPI Cloud client and its dependencies.
- **Starlette's `TestClient` now uses httpx2**, the successor of httpx; the tests use it for the concurrent requests too.
- **Python 3.14 starts `multiprocessing` workers with `forkserver` on Linux** (no longer `fork`), so the harness's worker
  functions are module-level and the input is passed to each worker explicitly.

## Compare with the other stacks

[C# (.NET) vs Python](../docs/compare/csharp-vs-python.md), [Go vs Python](../docs/compare/go-vs-python.md), [Java vs Python](../docs/compare/java-vs-python.md), [Kotlin vs Python](../docs/compare/kotlin-vs-python.md), [Node.js (TypeScript) vs Python](../docs/compare/nodejs-vs-python.md), [PHP vs Python](../docs/compare/php-vs-python.md), [Python vs Rust](../docs/compare/python-vs-rust.md). All numbers: [results](../docs/results.md).
