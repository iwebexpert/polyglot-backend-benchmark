import { defineConfig } from '@hey-api/openapi-ts';

// ../backend-go/openapi.yaml is the reference contract, produced from Go code
// (`make openapi`); everything in ./generated is produced from it. Neither is
// edited by hand. The other seven backends implement the same contract.
export default defineConfig({
  input: '../backend-go/openapi.yaml',
  // `.ts` import specifiers let Node run the demo directly (native type stripping).
  output: { path: './generated', module: { extension: '.ts' } },
  parser: {
    hooks: {
      operations: {
        // POST /api/calculate is a pure computation, not a change of state: generate
        // query options for it, so results are cached and refetched on invalidation.
        getKind: (op) => (op.method === 'post' && op.path === '/api/calculate' ? ['query'] : undefined),
      },
    },
  },
  plugins: [
    '@hey-api/typescript', // types.gen.ts: request/response types, enums as string unions
    'zod', // zod.gen.ts: Zod 4 schemas for components, requests and responses
    {
      name: '@hey-api/sdk', // sdk.gen.ts: typed functions, one per operationId
      validator: true, // validate requests and responses with the Zod schemas at runtime
    },
    '@hey-api/client-fetch', // fetch-based HTTP client, bundled into the output
    '@tanstack/react-query', // queryOptions / mutationOptions / query keys for TanStack Query v5
  ],
});
