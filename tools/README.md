# Cross-backend tools

Node.js scripts that check the eight backends against each other. In Docker they run in the `toolbox`
container (Playwright image) through `make`; with `LOCAL=1` they use the host's Node.js against the
development servers on ports 8888, 3000 and 8082–8087.

| Script | Make target | What it does |
| --- | --- | --- |
| `contracts-check.mjs` | `make contracts-check` | Generates TypeScript types and Zod from each backend's committed OpenAPI file; types must be mutually assignable, Zod must give the same verdicts |
| `parity.mjs` | `make parity N=20000 SEED=7` | Differential test: the same pseudo-random requests to all eight, compared with Go; successful calculations checked against the oracle |
| `oracle.mjs` | (library) | Independent exact implementation of the calculation with `BigInt` rational arithmetic |
| `e2e.mjs` | `make e2e ONLY="go kotlin"` | The shared frontend in headless Chromium against each backend, 11 steps |
| `screenshots.mjs` | `make screenshots` | Screenshots of the frontend and Scalar for the README |
| `backends.mjs` | (library) | Backend addresses (`BACKENDS=go=http://...,nest=...`), reset of program terms |
| `with-deps.sh` | (used by make) | Installs the npm workspaces for Linux inside the container, once per lockfile change |

All scripts take `--json <file>` where it makes sense; `make research` stores those files with the run.
See [docs/functional-testing.md](../docs/functional-testing.md).
