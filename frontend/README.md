# Mortgage Lab frontend

[Polyglot Backend Benchmark](../README.md) › Frontend of the Mortgage Lab demo application

Vite 8 + React 19 + TypeScript 6 + Zod 4 + TanStack Query 5. One frontend for all eight backends: they
implement the same contract.

```bash
make up                       # Docker: http://localhost:5173 on the Go backend
make switch BACKEND=rust      # Docker: point it at go | nest | dotnet | kotlin | rust | java | php | python
make web BACKEND=nest         # development server on the host (Node.js 24+)
```

In Docker the static build is served by nginx, which proxies `/api` to the backend named by `BACKEND`
([`nginx.conf.template`](nginx.conf.template)). The development server proxies `/api` to `API_URL`
([`vite.config.ts`](vite.config.ts)). Either way the browser sees one origin, so no CORS is needed.

## How the frontend uses the contract

No API type is declared by hand: everything comes from `@mortgage-lab/contracts`, generated from
`backend-go/openapi.yaml` ([docs/api-contracts.md](../docs/api-contracts.md)).

```ts
import type { CalculateRequest, Offer } from '@mortgage-lab/contracts';
import { zCalculateRequest } from '@mortgage-lab/contracts/zod';
import { calculateOffersOptions, updateProgramMutation } from '@mortgage-lab/contracts/react-query';

const offers = useQuery({ ...calculateOffersOptions({ body: request }), placeholderData: keepPreviousData });
const update = useMutation({ ...updateProgramMutation(), onSuccess: () => queryClient.invalidateQueries() });
```

- **`POST /api/calculate` is generated as a query** (the `getKind` hook in
  `contracts/openapi-ts.config.ts`): the request body is part of the query key, and offers are
  recalculated after a program is changed by invalidating the queries.
- **The SDK validates requests and responses** with the generated Zod schemas.
- **From the contract, not from UI code:** the term limits (`zCalculateRequest.shape.termYears`), the
  property types (`zPropertyType.options`), the operation descriptions in JSDoc.
- **Exhaustive `Record<ReasonCode, string>` and `Record<PropertyType, string>`:** a new enum value in
  the backend breaks the build after `make contracts` until a label is added.
- **Money never becomes a float:** cross-field rules compare cents as `BigInt`, display goes through
  `Intl.NumberFormat.format("2398.20")`, which formats numeric strings exactly.
- **Cross-field rules** (`price > 0`, `downPayment < price`) do not travel through OpenAPI, so they are
  repeated in `src/calculator.ts` for instant feedback. The backend checks them anyway; a checkbox
  turns the browser check off to show the backend's 422 mapped onto the form field.

## Things that needed attention

- TypeScript 7 (the Vite template default) cannot run the hey-api generator, which uses the TypeScript
  JS API; the workspace is pinned to TypeScript 6.0.3.
- Zod 4 runs `superRefine` on an object even when a field failed its `regex`; the cross-field rules
  check the format of the amounts first.
- Generated regex errors are technical; `src/errors.ts` replaces them with a readable message.
- API messages are English sentences; full localisation would need the contract to carry parameters
  instead of finished text.
- The SDK throws the RFC 9457 body as a plain object, not an `Error`, hence the `problemOf` type guard.
  TanStack Query retries are disabled for 4xx answers in `src/main.tsx`.
