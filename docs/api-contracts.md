# API contracts with a TypeScript frontend: OpenAPI, a generated client, Zod and TanStack Query

[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › API contracts

How the shared React frontend gets a typed, validated client for all eight backends from one OpenAPI
document, how the eight specs are kept compatible, and what survives the conversion between Zod and
OpenAPI.

## How the contract flows

```
backend-go (Go types + Huma tags) ──make openapi──▶ backend-go/openapi.yaml ──make contracts──▶ contracts/generated
                                                                                                    │
                                    frontend imports only @mortgage-lab/contracts ◀─────────────────┘
the other seven backends: same contract, checked by make contracts-check
```

- **The OpenAPI document is generated from backend code**, never written by hand, and committed. Each
  backend has a test that fails when the committed file differs from what the code serves. Seven
  backends emit OpenAPI 3.1; NestJS's `@nestjs/swagger` emits 3.0, which generates the same TypeScript
  types and Zod schemas.
- **[Hey API](https://heyapi.dev) (`@hey-api/openapi-ts` 0.99.0)** generates from Go's spec:
  TypeScript types, Zod 4 schemas, a fetch-based SDK that validates requests and responses with those
  schemas, and TanStack Query `queryOptions` / `mutationOptions` / query keys
  ([`contracts/openapi-ts.config.ts`](../contracts/openapi-ts.config.ts)).
- **The frontend declares no API type by hand.** Limits (`termYears` 5–30), enum values and operation
  descriptions come from the generated code; exhaustive `Record<ReasonCode, string>` maps turn a new
  enum value into a compile error.
- **[Scalar](https://scalar.com) serves each backend's spec at `/docs`**, version pinned, AI agent and
  telemetry off.

  <img src="images/scalar.png" alt="Scalar's API reference of the Go backend for POST /api/calculate: the request fields, an example request and an example response" width="900">
- **Compatibility of the eight specs** is checked by generating types and Zod from each one and comparing
  them ([functional-testing.md](functional-testing.md#2-contract-compatibility)).

```ts
// contracts/openapi-ts.config.ts: POST /api/calculate is a pure computation, so it is generated as a query
parser: { hooks: { operations: {
  getKind: (op) => (op.method === 'post' && op.path === '/api/calculate' ? ['query'] : undefined),
} } },
plugins: ['@hey-api/typescript', 'zod', { name: '@hey-api/sdk', validator: true }, '@hey-api/client-fetch', '@tanstack/react-query'],
```

```tsx
// frontend/src/App.tsx and Programs.tsx
const offers = useQuery({ ...calculateOffersOptions({ body: request }), placeholderData: keepPreviousData });
const update = useMutation({
  ...updateProgramMutation(),
  onSuccess: () => queryClient.invalidateQueries(), // new terms change the list and every calculation
});
```

## When generating a client pays off

**It is the natural choice when the backend is not TypeScript.** With Go, C#, Kotlin, Rust, Java, PHP or
Python, the OpenAPI document is the only machine-readable description of the API that the frontend can
use. Generating from it gives types, runtime schemas and query helpers that follow the backend
automatically, and a regeneration step in CI (`generate && git diff --exit-code`) shows every change of
the contract. It also pays off for external consumers, other languages, separate frontend repositories
and APIs with many operations.

**With a TypeScript backend there is an alternative.** When the backend validates with Zod (as the NestJS
backend here does) and frontend and backend live in one monorepo, the frontend can import the same
schemas for forms, response validation and types. A generator then recreates from the spec what already
exists, with the losses listed below; a thin hand-written layer of endpoint functions and query keys can
be simpler. Which one is better depends on the number of operations, the team and how the frontend is
released.

## Zod and OpenAPI: what survives the round trip

Zod → OpenAPI (`@nestjs/swagger`, `z.toJSONSchema`) and OpenAPI → Zod (generators such as Hey API) are
both lossy:

| Zod feature | In the OpenAPI document | Back in generated Zod |
| --- | --- | --- |
| `z.object`, `z.enum`, `z.string().regex()`, `.int().min().max()` | yes | yes |
| `.strict()` (unknown fields rejected) | `additionalProperties: false` | depends on the generator (`z.object` in Hey API 0.99.0) |
| `.meta({ id, description, examples })` | named component, description, examples (`example` in 3.0, `examples` in 3.1) | JSDoc only |
| `.refine()` / `.superRefine()` (e.g. `downPayment < price`) | **lost** | **lost** |
| Cross-field and business rules | **lost** (prose in `description` at best) | **lost** |
| `.transform()`, `.pipe()`, brands | only the input or the output shape | lost |
| `minProperties` (e.g. "PATCH needs at least one field") | `minProperties: 1` | depends on the generator |
| 64-bit integers | `int64` | `z.bigint()` / `BigInt` in some generators: a JSON number cannot be a `BigInt` |

Consequences:

- **Cross-field rules have to be written twice** if the browser should check them: in the backend
  (the source of truth) and in the frontend for instant feedback. `frontend/src/calculator.ts` does
  this, and the browser test checks that the backend's 422 for the same rule is mapped onto the form.

  <img src="images/frontend-validation.png" alt="The backend's 422 error for a down payment equal to the price, shown under the down-payment field of the form" width="340">

- **Never trust generated Zod for business rules;** use it for shapes and formats.
- **Integers should be `int32`** unless 64 bits are really needed (this project overrides Huma's default `int64`).

## Detecting contract drift

1. **The generated spec is committed**, and a backend test fails when it differs from what the code serves.
2. **The client is regenerated and type-checked** (`make contracts` here; `generate && git diff --exit-code`
   in CI). Stale generated code is otherwise invisible: a removed field keeps compiling until the client
   is regenerated.
3. **Several backends implementing one contract** are compared through their generated types and Zod
   verdicts (`make contracts-check`).
4. **Runtime validation of responses** catches what slipped through: a server deployed ahead of the
   client, a proxy rewriting a body.

## Validating responses at runtime

Hey API's SDK with `validator: true` parses every response with the generated Zod schema. Costs: CPU per
response (small for bodies of a few kilobytes) and a hard failure on any drift, which is the point. For
large lists, validate in development and tests only, or validate a sample.

## TanStack Query: keys, queries, mutations, invalidation

- **Queries are `queryOptions` objects**, reusable in `useQuery`, `prefetchQuery` and loaders; the key
  is part of the object, so it cannot drift from the function.
- **A POST can be a query** when it is a pure computation (here `/api/calculate`): the body goes into
  the key, results are cached per input, `placeholderData: keepPreviousData` keeps the old offers on
  screen while new ones load.
- **Mutations are `mutationOptions` objects**; invalidation belongs to the mutation:
  `onSuccess` → `invalidateQueries({ queryKey: prefix })`.
- **Design keys for invalidation by prefix** (`['programs']`, `['calculations', body]`) when writing them
  by hand. The generated keys are objects (`[{ _id: 'calculateOffers', … }]`); this frontend simply
  invalidates everything after a PATCH, which is right for a page with two queries.
- **Do not retry 4xx answers** (`frontend/src/main.tsx`); retry only network and server errors.

---

Previous: [Languages and architecture](language-comparison.md) · Next: [FAQ](faq.md) · [All documents](README.md)
