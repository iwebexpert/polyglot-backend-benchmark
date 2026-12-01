# PHP backend: Symfony on FrankenPHP

[Polyglot Backend Benchmark](../README.md) › PHP backend of the Mortgage Lab demo API

**PHP 8.5 + [Symfony](https://symfony.com) 8.1 on [FrankenPHP](https://frankenphp.dev) 1.13 (worker mode) +
[NelmioApiDocBundle](https://github.com/nelmio/NelmioApiDocBundle) 5.13 + `BcMath\Number`.** The same API as the other
backends; the shared frontend works with it unchanged.

Nothing PHP-related is installed on the host: PHP, Composer and the tools live only in Docker (the official
`dunglas/frankenphp` image, native arm64 and amd64). The source stays in a normal directory.

## Run

| | Command | Where |
| --- | --- | --- |
| Production image | `make up` from the repository root | `http://localhost:8086` |
| Development (FrankenPHP worker, restarts on file changes) | `make php` (foreground) or `make php-up` / `make php-logs` | `http://localhost:8086` |
| Restart the development server (e.g. after `composer.json` changes) | `make php-restart` | |
| Stop the development containers | `make php-down` (vendor/, var/ and caches stay in volumes) | |
| Tests | `make test-php` | PHP-CS-Fixer check, PHPStan (level max), PHPUnit |
| Export the spec | `make php-openapi` | writes `openapi.json`; a test fails while it is out of date |
| Production image alone | `make php-prod` | `http://localhost:8086` |

Without make, from `backend-php/`: `docker compose up dev`, `docker compose run --rm tools composer test`,
`docker compose run --rm -T tools php bin/console app:openapi > openapi.json`,
`docker compose --profile prod up --build prod`, `docker compose --profile prod down`.

API documentation: `http://localhost:8086/docs` (Scalar), spec (OpenAPI 3.1) at `/openapi.json` and `/openapi.yaml`.

The test command ends with PHPUnit's summary, `OK (72 tests, 200 assertions)`, or on failure
`Tests: 72, Assertions: 200, Failures: 1.` (plus `Errors: n`, `Warnings: n` when there are any).

## Editing code

1. Edit the files on the host; they are bind-mounted into the `dev` container.
2. FrankenPHP watches the project (`FRANKENPHP_WORKER_CONFIG=watch`, as in the Symfony Docker template's development
   setup) and restarts its PHP workers when a `.php` or `.yaml` file changes; the change is visible in well under a
   second. Symfony runs in the `dev` environment with debug on, so the container and routes are rebuilt when needed.
3. Errors show up in `make php-logs`. The development server logs Symfony's debug messages (Symfony's built-in logger;
   there is no Monolog), the production image logs only errors.
4. After a contract change: `make php-openapi && make test-php`.

## Docker

| Target | Image | Contents |
| --- | --- | --- |
| `dev` | `mortgage-lab/php-dev:local` | FrankenPHP image with APCu, bcmath, pcntl, Composer 2.11.2, `php.ini-development`; used by the `dev` and `tools` services |
| `prod` | `mortgage-lab/php:local` | `debian:13.7-slim` with the FrankenPHP and PHP binaries, the extensions and the shared libraries they load, the application in `/app`; user 33 (www-data); plain HTTP on 0.0.0.0:8080 |
| `bench` | `mortgage-lab/php-bench:local` | the production image plus `bench/bench.php` and the pcntl extension; entrypoint `php -d opcache.enable_cli=1 /app/bench/bench.php` |

`vendor/`, `var/` and Composer's cache are Docker volumes; `dev` and `tools` have separate `vendor/` and `var/`
volumes, so tests can run next to the development server. The production build uses a BuildKit cache mount for
Composer's cache.

### Production image

The stages follow the production configuration of the official Symfony Docker setup
([dunglas/symfony-docker](https://github.com/dunglas/symfony-docker), `Dockerfile`, `frankenphp/Caddyfile`,
`frankenphp/conf.d/*.ini`, `docs/production.md`, read at commit `92d0d49` of 2026-10-23):

| Setting | Value here | Source |
| --- | --- | --- |
| Server | FrankenPHP 1.13.5 (Caddy 2.11.9 with PHP 8.5.12 ZTS embedded), one process | template |
| Worker mode | `worker { file ./public/index.php }`: each worker thread boots the Symfony kernel once and serves requests in a loop; Symfony Runtime's `FrankenPhpWorkerRunner` | template `Caddyfile`; `symfony/runtime` (native FrankenPHP support since Symfony 7.4) |
| Threads | FrankenPHP's defaults: 2 worker threads per available CPU plus one regular PHP thread (4 + 1 with 2 vCPUs) | [FrankenPHP configuration](https://frankenphp.dev/docs/config/) defaults; not tuned (see below) |
| Worker restart | after 500 requests (`FRANKENPHP_LOOP_MAX` default) | `symfony/runtime` default |
| Environment | `APP_ENV=prod`, `APP_DEBUG=0` | template, [Symfony deployment](https://symfony.com/doc/current/deployment.html) |
| `php.ini` | `php.ini-production` (`memory_limit=128M`, assertions off) | template |
| OPcache | `memory_consumption=256`, `max_accelerated_files=32531`, `interned_strings_buffer=32`, `enable_file_override=1`, `validate_timestamps=0` | template `10-app.ini` / `20-app.prod.ini`, [Symfony Performance](https://symfony.com/doc/current/performance.html) |
| Preloading | `opcache.preload=config/preload.php` (the class list Symfony writes when it warms the cache), `opcache.preload_user=www-data` | template `20-app.prod.ini`, Symfony Performance |
| Container in one file | `.container.dumper.inline_factories: true` | Symfony Performance (production checklist) |
| realpath cache | `realpath_cache_size=4096K`, `realpath_cache_ttl=600` | template `10-app.ini`, Symfony Performance |
| JIT | PHP's default: off (`opcache.jit=disable` since PHP 8.4) | PHP defaults |
| Composer | `install --no-dev`, `dump-autoload --no-dev --classmap-authoritative` | template, Symfony Performance |
| Cache | `bin/console cache:warmup` at build time (container, routes, serializer and validator metadata, preload list) | template (Flex's `cache:clear` auto-script) |
| `GODEBUG=cgocheck=0` | the default of the FrankenPHP images, kept in the slim image | [FrankenPHP performance](https://frankenphp.dev/docs/performance/) |
| Access log | none: the template's `log` directive is removed | benchmark rule: no backend logs requests |
| Compression | none: the template's `encode zstd br gzip` is removed | none of the backends compresses responses |

Removed from the template because the API does not use them: the Mercure and Vulcain modules, the `file`/libmagic
binary, CA certificates and OpenSSL configuration (no outgoing TLS), the `intl` and `zip` extensions, the
`docker-entrypoint` script (project creation and database waiting) and the `HEALTHCHECK` (a PHP process every 30 s;
the other images have none). TLS is off: `SERVER_NAME=:8080` serves plain HTTP, as the template documents for
"Disabling HTTPS".

Not applied, although an official source mentions it: FrankenPHP's advice to size `num_threads`, workers and
`max_threads` by load testing (the benchmark uses runtime defaults), `GOMEMLIMIT` (FrankenPHP already sets it from the
container's memory limit at start-up), and the `symfony/deepclone` extension from Symfony 8.1's checklist (0.8.x, not
in the template; it speeds up container compilation and restoring cached objects, which in worker mode happen once
per worker).

**The classic alternative** is nginx in front of PHP-FPM: nginx terminates HTTP and forwards each request over
FastCGI to a pool of PHP processes, each of which bootstraps the application for every request (OPcache and
preloading make that cheap, but nothing stays in memory between requests). It needs two programs per container,
against the "one process per container" rule of the benchmarks, and the official Symfony Docker setup uses
FrankenPHP instead.

## Layout

| Path | Go counterpart | Contents |
| --- | --- | --- |
| `src/Domain/Application.php`, `Program.php`, `Offer.php`, `Payment.php`, `Reason.php`, `TermsUpdate.php`, `FieldError.php`, `PropertyType.php`, `ReasonCode.php` | `internal/mortgage/mortgage.go` | Readonly value classes, backed enums with wire codes, `Offer` with a payment or reasons (named constructors) |
| `src/Domain/Annuity.php`, `Decimals.php` | `internal/mortgage/annuity.go` | Annuity on `BcMath\Number`, the rounding policy in one place |
| `src/Domain/Rules.php` | `internal/mortgage/rules.go` | Checks and eligibility rules as plain functions in typed constant lists |
| `src/Domain/Mortgage.php` | `Calculate`, `DefaultPrograms` | `calculate()`, default programs |
| `src/Domain/InvalidInput.php`, `MonthsOutOfRange.php` | `ValidationError` | Domain exceptions |
| `src/Store/ProgramStore.php` | `internal/store/programs.go` | Program list in APCu (shared by all threads), updates under a file lock |
| `src/Api/Contract/` | `internal/api/contract.go` | Wire types `MoneyInput`/`Money`/`Percent`, request and response DTOs, their OpenAPI attributes, `Shape` (structural constraints), `ErrorModel` |
| `src/Api/Http/RequestResolver.php` | Huma validation | JSON body: shape check (every structural error at once), then the Serializer binds the DTO; path id length |
| `src/Api/Http/MortgageController.php` | `internal/api/api.go` | The three endpoints with their OpenAPI operations |
| `src/Api/Problem.php`, `Http/ProblemListener.php` | `problem()` | RFC 9457 errors |
| `src/Api/Http/DecimalStringNormalizer.php` | `Decimal` JSON (un)marshalling | Serializer normalizer for the decimal strings |
| `src/Api/Docs/` | Huma's OpenAPI and docs | Scalar page, `/openapi.json` and `/openapi.yaml`, `app:openapi` export, enum descriptions |
| `src/Kernel.php`, `public/index.php`, `bin/console`, `config/` | `cmd/server/main.go` | Symfony kernel (MicroKernelTrait), front controller, configuration |
| `frankenphp/` | – | Caddyfile and PHP settings of the Symfony Docker template |
| `bench/bench.php` | `cmd/bench` | In-process benchmark harness (plain PHP, no framework) |
| `tests/` | `*_test.go` | `DomainTest`, `StoreTest`, `ApiTest` (PHPUnit, `WebTestCase` with `KernelBrowser`) |

`src/Domain` uses only PHP and `BcMath\Number`: no Symfony, Nelmio or OpenAPI attributes. `config/reference.php` is
generated by Symfony 7.4+ in debug mode (an array-shape reference for PHP configuration files) and committed, as
Symfony intends; it is not used at run time and is left out of linting, analysis and the image.

## Why Symfony

Frameworks considered on 2026-11-28 (Packagist and GitHub figures of that day; survey: JetBrains
[State of PHP 2025](https://blog.jetbrains.com/phpstorm/2025/10/state-of-php-2025/), Developer Ecosystem Survey 2025,
1,720 developers with PHP as their main language):

| Framework | Latest stable on 2026-11-28 | Packagist downloads, last 30 days / total | GitHub stars | Used by (JetBrains 2025) | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Symfony** | 8.2.0 (2026-11-27); used here: 8.1.11 (2026-11-04); LTS: 7.4.25 | `symfony/framework-bundle` 10.4 M / 290 M (components: `symfony/http-kernel` 36.3 M / 990 M, also used by Laravel and Drupal) | 31.5k (`symfony/symfony`) | 23% | typed DTOs through the Serializer and Validator, attribute routing and DI, PHPStan level max without a framework plugin, LTS releases and a written BC promise |
| Laravel | 13.44.1 (2026-11-24) | `laravel/framework` 29.0 M / 637 M | 85.4k (`laravel/laravel`), 35.2k (`laravel/framework`) | 64% | the most popular and very productive; request data are arrays (typed DTOs need `spatie/laravel-data`), facades and Eloquent rely on magic methods (static analysis needs Larastan), OpenAPI from code only through third-party tools (Scramble 0.13, L5-Swagger), no LTS |
| Laminas / Mezzio | Mezzio 3.29.0 (2026-11-10), laminas-mvc 3.8.0 (2024-11-21) | `mezzio/mezzio` 0.14 M / 4.5 M; `laminas/laminas-mvc` 0.55 M / 28.6 M | 398 / 174 | not listed | PSR-7/15 middleware, clean and typed, but a small community; OpenAPI through swagger-php by hand |
| API Platform | 5.0.9 (2026-11-20) | `api-platform/core` 1.4 M / 57.1 M | 9.2k (`api-platform/api-platform`) | not listed | a layer on Symfony or Laravel that generates OpenAPI 3.1 and validation from resources; built for resource-oriented CRUD (often with Doctrine), while this API is three operations around a calculation |
| CakePHP | 5.4.5 (2026-11-22) | 0.65 M / 22.0 M | 8.8k | "smaller but stable share" | convention-driven full-stack MVC; smaller ecosystem for OpenAPI and typed request mapping |
| Yii 2 | 2.0.55 (2026-05-09) | 0.78 M / 33.7 M | 14.3k | "smaller but stable share" | mature full-stack MVC; same limits as CakePHP for this API |

Laravel is the most used PHP framework by a wide margin, and it was the serious alternative. It is a strong choice for
product teams, and its validator, which checks the raw input array, reports every field error at once, which suits
the first validation stage of this API. Against the criteria of this project (strict typing, OpenAPI 3.1 from code,
a reference implementation meant to be maintained for years) Symfony fits better:

- **Typed request handling.** Requests are bound to readonly DTO classes by the Serializer, constraints are Validator
  objects, controllers receive typed arguments (`CalculateRequest $body`, `ProgramId $programId`) through value
  resolvers, and responses are DTOs normalized by the Serializer. PHPStan runs at its highest level with no Symfony
  plugin. In Laravel the same needs `spatie/laravel-data` and Larastan.
- **OpenAPI 3.1 from code** with NelmioApiDocBundle: operations from the routes and controller attributes, schemas
  from the DTO classes (property types, PHPDoc, attributes), named components, patterns and examples
  ([design notes](#design-notes) list the two adjustments). Laravel has no first-party generator.
- **Release policy.** Symfony publishes a minor version every six months and an LTS version every two years (7.4:
  bug fixes until November 2028, security fixes until November 2029; 8.4 LTS is due in November 2027), with a
  [backward compatibility promise](https://symfony.com/doc/current/contributing/code/bc.html) for minor versions and
  deprecations before removals. Laravel supports each yearly major version for 18 months (bug fixes) and two years
  (security fixes), with no LTS ([Laravel support policy](https://laravel.com/docs/13.x/releases)).
- **Components everywhere.** Symfony's components are the base of Laravel (`laravel/framework` requires
  `symfony/http-kernel`, `console`, `routing` and others), Drupal and API Platform, so they are among the most used and
  reviewed PHP code.

Symfony 8.1 is a standard release (support until January 2027). A production system would follow the minor releases
or stay on 7.4 LTS until 8.4.

**Why not `#[MapRequestPayload]`**, Symfony's built-in DTO binding: it deserializes first and runs the Validator only
on a DTO that could be built (`RequestPayloadValueResolver` skips validation when there are type errors), so a type
error and a range error in the same body are not reported together, and its error body is Symfony's own format. The
contract needs every structural error at once in the shared problem format, so `RequestResolver` checks the decoded
JSON against a Validator `Collection` constraint first and lets the Serializer bind the DTO afterwards: the same two
components in the other order.

## Why `BcMath\Number`

| Library | Latest stable | Popularity | Representation | Fit for money |
| --- | --- | --- | --- | --- |
| **`BcMath\Number`** (ext-bcmath) | part of PHP 8.5.12 (object API since PHP 8.4) | ships with PHP (bundled extension, enabled in the image) | arbitrary-precision decimal implemented in C, immutable object | operators (`+ - * / ** <=>`), an explicit scale for every division, `round()` with `RoundingMode::HalfAwayFromZero` and `PositiveInfinity`, exact powers |
| brick/math (`BigDecimal`) | 1.0.0 (2026-09-12) | 34.9 M downloads / 30 days (mostly as a dependency of Laravel and ramsey/uuid), 2.2k stars | arbitrary precision in PHP, using GMP or BCMath when installed | clean immutable API with a scale and rounding mode on every division; no operators |
| moneyphp/money | 4.9.0 (2026-05-04; 4.10.0 on 2026-11-23) | 6.1 M / 30 days, 4.9k stars | amount in minor units plus a currency | the right `Money` type for amounts with currencies and allocation; rounds to minor units at every multiplication and division, so not for 20-digit intermediates |
| ext-decimal (PECL `decimal`) | 2.0.1 (2026-04-11) | 345 stars | libmpdec, precision in significant digits (like decimal.js) | correct and fast, but a separate PECL extension with a small community; scale is not part of the type |
| `float` | – | – | IEEE 754 binary | never for money |

`BcMath\Number` is PHP's own decimal type: no third-party dependency, implemented in C, immutable, and since PHP 8.4
it has operators and a `round()` that takes the same rounding modes as the rest of the language. It is arbitrary
precision like Go's shopspring/decimal and Kotlin's `BigDecimal`, so `(1 + r)^n` is computed exactly (7,200
fractional digits for 360 months) and then rounded to 20 places. Its one trap is division: a quotient is truncated at
the requested scale, without a rounding mode, so the domain divides with one extra digit and then rounds
(`Decimals::divide`), which gives exactly the half-away-from-zero result. brick/math would have been the choice for
PHP versions before 8.4, and moneyphp/money is what a real system would put at its boundaries (amount plus currency).

## Design notes

- **Rounding policy** in `Decimals` and `Annuity`: money rounded once to cents half away from zero, the monthly rate
  and the growth factor rounded to 20 places, the minimum down payment rounded towards +∞. Every division names its
  scale; the `/` operator is never used (it truncates at the dividend's scale plus 10).
- **Rules are plain functions in lists:** `Rules::APPLICATION_CHECKS` and the others are typed class constants holding
  first-class callables (`self::pricePositive(...)`), possible in constant expressions since PHP 8.5.
  `Program::withTerms()` uses PHP 8.5's `clone($this, [...])` on a readonly class.
- **Errors:** business rules throw `InvalidInput` with every violation; structural and HTTP errors are `Problem`
  exceptions; `ProblemListener` turns any exception into `application/problem+json` (an unexpected one into a 500
  without internals). Expected errors are logged at debug level (`framework.exceptions`), so the production logger,
  which writes errors to stderr, stays silent.
- **Shared state:** FrankenPHP serves requests from several PHP threads that share no PHP memory, and the store must
  show a PATCH to the next request whichever thread serves it. The program list therefore lives in **APCu**, the shared
  memory of the server process (the Symfony Docker template installs APCu): one entry with the whole list, replaced
  atomically, so a reader always gets a complete snapshot. An update takes an exclusive `flock()` on a lock file
  (`var/cache/prod/programs.lock`), reads the list, validates the new terms and stores the new list: updates are
  serialized and none is lost (copy on write behind a lock, like the other backends). The default list is created
  with `apcu_entry()`, atomically. APCu could evict entries if its 32 MB filled up, which one small entry never does;
  a multi-container deployment would use Redis or a database instead. `StoreTest` checks for torn updates with forked
  processes, which share APCu's memory as threads do.
- **Worker mode:** services are created once per worker; no service caches request data, and the store reads APCu on
  every call.
- **Decimal strings:** `MoneyInput`, `Money` and `Percent` wrap a `BcMath\Number`, describe themselves as named
  OpenAPI components (Nelmio's `SelfDescribingModelInterface`) and are (de)serialized by `DecimalStringNormalizer`.
  Patterns are checked with PCRE without `/u` (so `\d` accepts ASCII digits only) and with `/D` (so `$` does not
  accept a trailing newline).
- **OpenAPI:** NelmioApiDocBundle generates the document from the routes and attributes (`documentation.openapi:
  3.1.0`); `OpenApiDocument` sorts keys and makes two adjustments to component properties, listed in its docblock:
  `example` becomes the 3.1 list `examples`, and `default: null` / null alternatives of optional members are removed
  (they are absent, never null). Component names of the `*Dto` classes come from `nelmio_api_doc.models.names`; the
  descriptions of the domain enums from `EnumDescriber`. The error model marks `status`, `title` and `detail` as
  required, like .NET, Kotlin and Rust (an allowed difference).
- **Scalar** is the same pinned static page as in the other backends; Nelmio's own UI controllers are not routed.
- **Benchmark harness:** plain PHP calling the domain code, with the production `php.ini` and OPcache enabled for the
  CLI (the CLI SAPI disables it by default; the server has it on). `offers_parallel` forks worker processes with
  `pcntl_fork`, PHP's standard way to use several cores from the CLI; each has its own copy of the inputs and is driven
  over a Unix socket pair. PHP has no per-thread allocation counter, so `allocBytesPerOp` is `null`, as for Node.js.
- **Dependencies:** exact versions in `composer.json`, `composer.lock` committed, Composer's `policy.cooldown` (14
  days) so that `composer update` only picks releases at least two weeks old.

## Things that needed attention

- **Security advisories against the pinned Symfony 8.1.11.** Composer 2.11 refuses package versions with known
  advisories. Eight advisories published on 2026-11-25 are fixed in 8.1.12 (released that day, too recent for the
  two-week rule). None concerns a feature this API uses (HTTP workers under the CLI SAPI, HTTP clients, redirects of
  routes starting with a slash-accepting placeholder, fragments, URL generation, the CSV encoder, discriminator maps);
  each is ignored in `composer.json` with its reason. A later Symfony 8.1 release that contains the fixes and meets
  the two-week rule replaces this exception.
- **NelmioApiDocBundle 5.13 and OpenAPI 3.1:** it validates model attributes as OpenAPI 3.0 even in a 3.1 document
  and silently drops properties with `examples` (fixed in 5.14.0 of 2026-11-17). The DTOs declare `example`, which the
  document turns into `examples`.
- **Nelmio model aliases** must list nested models first: Nelmio names a model when it first meets it, so `Offer`
  before `Payment` left the latter as `PaymentDto`.
- **A controller argument named `$id`** receives the raw route attribute (`RequestAttributeValueResolver` runs before
  custom resolvers), hence `ProgramId $programId`.
- **`RoundingMode` is a global enum:** inside a namespace, an unqualified `RoundingMode::HalfAwayFromZero` points to a
  class that does not exist. PHPStan caught it before the first test ran.
- **The template's Caddyfile logs every request** (its `log` directive); the directive is removed.
- **`/app/var` ownership:** the template copies `/app` without `var/` (`COPY --exclude`) and `var/` separately as
  www-data; this Dockerfile copies `/app` whole and fixes the owner of `var/` afterwards.
- **`#[MapRequestPayload]`** cannot report type and constraint errors together (see [Why Symfony](#why-symfony)).
- Symfony's router answers `GET /api/programs/` (trailing slash) with its standard 301 redirect to `/api/programs`;
  Go answers 404. The differential test does not send such paths.
- PHP-CS-Fixer formats PHP 8.5's `clone($x, [...])` as `clone ($x, [...])`; both are valid.

## Compare with the other stacks

[C# (.NET) vs PHP](../docs/compare/csharp-vs-php.md), [Go vs PHP](../docs/compare/go-vs-php.md), [Java vs PHP](../docs/compare/java-vs-php.md), [Kotlin vs PHP](../docs/compare/kotlin-vs-php.md), [Node.js (TypeScript) vs PHP](../docs/compare/nodejs-vs-php.md), [PHP vs Python](../docs/compare/php-vs-python.md), [PHP vs Rust](../docs/compare/php-vs-rust.md). All numbers: [results](../docs/results.md).
