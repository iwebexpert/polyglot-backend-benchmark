# Functional equivalence: checking that eight backends give identical answers

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Functional equivalence

Eight implementations are only worth comparing if they do the same thing. This document lists the
checks that establish that, what each one compares, and every difference that is allowed. The
numbers of the reference run are in [results.md](results.md#functional-equivalence).

```bash
make test                    # all of the below, in Docker
make test-unit               # unit and API tests of each backend
make contracts-check         # TypeScript types and Zod schemas generated from the eight specs
make parity N=20000 SEED=7   # differential test with the exact oracle
make e2e ONLY="go kotlin"    # browser scenario of the shared frontend
make parity LOCAL=1          # the same checks with the host's Node.js against local servers
```

## 1. Unit and API tests in each backend

Each backend has its own tests in its idiomatic framework: Go `testing` + `humatest`, Vitest +
supertest, xUnit v3 + `WebApplicationFactory`, JUnit 6 + MockMvc (Kotlin and Java), `cargo test` + rstest
with the Axum router called in-process, PHPUnit + Symfony's `WebTestCase`, pytest + FastAPI's
`TestClient`. Each also runs the stack's usual static gates before the tests (vet, type checker, linter,
formatter check). They cover the same ground:

- **Annuity:** reference values computed outside the backends' code in Python (the test comments name the
  `decimal` module, the Python backend's tests exact `fractions.Fraction` arithmetic; the exact oracle is the
  check that shares nothing with any backend), the zero rate, a result exactly on half a cent, the limits of
  the term.
- **Input rules:** price > 0, down payment ≥ 0 and < price, term within 5–30 years; boundaries on both
  sides (4, 5, 30, 31 years; a down payment one cent below the price).
- **Eligibility:** minimum down payment (including a fractional percentage one cent short), allowed
  property types, the family-program condition, several reasons at once.
- **API:** every structural error (types, patterns, ranges, enums, unknown and missing fields, numbers
  sent as strings, non-ASCII digits, three decimal places), several errors in one answer, structure
  checked before business rules, PATCH of program terms (empty body, out-of-range values, `null`, an
  unknown program, an over-long id), the RFC 9457 body, the content types.
- **Contract drift:** a test fails when the committed OpenAPI file differs from what the code serves.

## 2. Contract compatibility

[`tools/contracts-check.mjs`](../tools/contracts-check.mjs) generates TypeScript types and Zod schemas
from each backend's committed OpenAPI document with the same generator the frontend uses (hey-api),
then:

1. compiles a file that assigns every API type of each backend to the Go type and back (`tsc`): the
   types must be mutually assignable;
2. runs the generated Zod schemas of all eight on the same 23 payloads (valid, boundary and invalid
   requests and responses) and compares the verdicts.

No server is needed: the committed specs are the subject.

## 3. Differential test with an exact oracle

[`tools/parity.mjs`](../tools/parity.mjs) sends the same pseudo-random requests (fixed seed, a linear
congruential generator, so every run with the same seed sends the same requests) to all eight running
backends and compares the answers with Go's:

- amounts from 0 to 10¹² with zero, one or two decimals; down payments from 0% to 120% of the price;
  terms from 0 to 40 years; unknown property types; amounts sent as JSON numbers, terms sent as
  strings, unknown fields;
- every 50 requests, a PATCH of random program terms (valid and invalid values, an unknown program, an
  empty body) followed by `GET /api/programs`, so later calculations run on changed terms.

Comparison rules:

| Answer of the reference | Compared |
| --- | --- |
| 200 | the whole body, as canonical JSON |
| 404, or 422 from a business rule | the whole body |
| 422 from structural validation | the status and the sorted list of error locations; the wording comes from eight different validators |

Every successful calculation of the reference is also checked against
[`tools/oracle.mjs`](../tools/oracle.mjs): exact BigInt arithmetic implementing the documented rounding
policy, with no code or library shared with the backends ([financial-arithmetic.md](financial-arithmetic.md)).
Since every other backend must give the same canonical JSON as the reference, the oracle
check covers all eight. The research runs three seeds: 3,000 requests (seed 42), 20,000 (seed 2026) and
20,000 (seed 7). With the PATCH and the `GET` sent after every 50 requests, each backend answered 44,720
requests in all (43,000 + 2 × 860); the "identical" counts in the results tables include them.

## 4. Browser scenario

[`tools/e2e.mjs`](../tools/e2e.mjs) starts the frontend's development server against each backend
and drives it in headless Chromium (Playwright), 11 steps:

1. the initial calculation shows three offers;
2. Bank A's monthly payment is $2,398.20 ($400,000 at 6% for 30 years);
3. Bank B is unavailable with a readable reason;
4. the browser rejects a down payment equal to the price (hand-written cross-field rule);
5. the browser rejects a 31-year term (rule generated from the contract);
6. with the browser rule turned off, the backend's 422 is shown under the down-payment field;
7. the offers show the failure state;
8. a PATCH of Bank B's terms is saved and the canonical value is shown;
9. the offers are refetched: Bank B is available at 5.5% ($2,271.16);
10. a backend-only rule (rate > 0) answers 422 under the Bank A rate field;
11. no console errors.

## 5. Correctness under load

The HTTP benchmark verifies every request variant against the oracle before the load starts, then
compares every response during the load with those verified bytes (k6). The reference results report
the number of bad responses for every run ([methodology.md](methodology.md#http)). The limits of this
check: there are 16 different request bodies, so a cache keyed by the body would pass it (the code has
none); the warm-up phase's comparisons are not kept; and a bad response is reported, not acted on
automatically. Neither published run had a bad or failed response.

## Allowed differences

These differences are known, documented and accepted. On the inputs the tests send, everything else is
identical; the next section lists differences on inputs they do not send.

| Difference | Where | Why it is accepted |
| --- | --- | --- |
| A missing required field is reported at `location: "body"` by Go, at `body.<field>` by the others | 422 bodies | Huma reports the object that lacks the property; the field name is in the message. The differential test does not generate missing fields; the unit tests pin each backend's behaviour. |
| Wording of structural validation messages | 422 bodies | Eight validators (Huma, Zod, Pydantic, custom pre-binding validators in .NET, Kotlin, Rust, Java and PHP). Locations, statuses and business-rule messages are identical. |
| Go's JSON bodies end with a newline | bytes on the wire | `json.Encoder` appends `\n`; the JSON is identical. Load tests compare each backend with its own verified bytes. |
| The error model in OpenAPI: every backend except Go and NestJS marks `status`, `title` and `detail` as required | specs | Stricter but compatible; the contract check reports it as informational. |
| OpenAPI 3.0 (NestJS) instead of 3.1 | specs | `@nestjs/swagger` emits 3.0; the generated TypeScript types and Zod schemas are identical. |
| `/docs` answers with a redirect to `/docs/` (.NET) | documentation | Scalar's ASP.NET Core integration; the page is the same. |
| FastAPI writes integer bounds as `5.0` (`minimum`, `maximum`) | Python spec | The same value in JSON Schema; generated types and Zod schemas are identical. |
| Requests outside the contract: an empty body (400 or 422 at `body`), duplicate JSON keys (rejected or last one wins), a missing or wrong `Content-Type`, a trailing slash (404, or the framework's redirect), a wrong method (405 with or without a problem body) | HTTP edge cases | Each framework's standard behaviour; none of these requests is valid in the contract, and every backend rejects or redirects them without computing anything. The differential test does not send them. |

## Differences on inputs the tests do not send

Found by reading the code after the runs, not by running the backends; none affects a request of the
benchmark, and none was changed.

- **The property type as a number or in another case.** .NET's enum converter accepts `"propertyType": 0`
  or `1` and `"SECONDARY"`; the others answer 422.
- **A line break after a money string.** .NET's pattern accepts `"100\n"` (a final line break matches `$`),
  but its number parser then fails, and the error is not caught as a validation error, so .NET most likely
  answers 500 where the others answer 422.
- **A whole number written with a fraction.** NestJS accepts `"termYears": 30.0` (JSON parsing makes it
  the integer 30); the others reject it.
- **`additionalProperties: false`** is missing from the request schemas of the Kotlin and Java OpenAPI
  documents, although both reject unknown fields at run time; the contract check does not compare it.
- **Rounding of the 28-digit types near a half cent.** .NET's `System.Decimal` and `rust_decimal` round
  every product and quotient to 28–29 significant digits. A model of .NET's calculation gave a different
  cent from the policy for constructed loans of about $10,000,000,000 and more whose exact payment lies
  within about 10⁻¹⁷ of a cent of a half cent; the 60-digit types and the exact ones agreed with the policy
  there. Random inputs essentially never produce such a case, so the 74,364 checked offers say nothing
  about it, and the real backends were not run on those inputs. The claim that the eight compute the same
  cents holds for the tested inputs.

## What is not covered

- Concurrency semantics beyond "concurrent updates and reads do not corrupt the store": the Go, .NET,
  Kotlin, Rust and Java stores have concurrency tests (Go's run with the race detector; Rust's compiler
  rules out data races); PHP keeps the programs in APCu, the server's shared memory, with updates
  serialized by a file lock and a test with forked processes; NestJS and Python run their handlers on one
  event loop. There is no linearizability check.
- Behaviour under memory pressure, slow clients or malformed HTTP.
- Locales and number formats other than the API's strict decimal strings.

---

Previous: [Decimal arithmetic for money](financial-arithmetic.md) · Next: [Languages and architecture](language-comparison.md) · [All documents](README.md)
