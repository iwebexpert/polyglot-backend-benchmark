# Contributing to Polyglot Backend Benchmark

Thank you for looking into the study. Corrections, reproductions on other hardware and improvements to
an implementation are all welcome. Everything runs in Docker; nothing needs to be installed on the host
except Docker and `make`.

## Ground rules

- **Same contract, same answers.** Every backend implements the same API and must give the same answers
  as the Go reference in the differential test (`make parity`, compared as canonical JSON) and match the
  exact oracle.
- **Defaults are part of the comparison.** Production images use each framework's documented production
  configuration and the runtime's defaults. A change that tunes one backend (thread counts, GC settings,
  worker processes) is welcome as a documented variant, not as a silent change to the reference setup.
- **Numbers come from runs.** Do not edit generated tables or charts by hand; they come from
  `benchmarks/report.mjs` and the raw data in `results/`.
- **English only** in code, comments and documentation.

## Checks

```bash
make test            # unit tests of all backends, contract check, differential test, browser E2E
make test-rust       # one backend's tests (test-go, test-nest, test-dotnet, ...)
make benchmark       # quick benchmark (about a minute of measurements)
```

## Sharing a reproduction

Results from other machines are especially useful. Run `make research MODE=full` (five passes, about 4.4 hours
of measurements plus image builds), then `make compare` to see your run next to the reference, and open an
issue with `environment.json` and `summary.md` from your `results/local/...` directory. On the two
machines measured so far the order of the stacks was the same, the ratios between them moved by up to
41% and the absolute numbers by a factor of 1.5–2 ([two machines](docs/platforms.md)); a
third machine shows how far that holds. On Linux, run as root so the host monitor can create its cgroup
slice.

**Check what you share before you publish it.** The results describe your machine, and some files can
name things on it. `environment.json` lists the CPU, memory, operating system and Docker versions (no host
name, user name or path); the HTTP results (`http*.json`) record, under `quiet`, the names of other
containers on the same Docker engine that were busy before a measurement; and logs you add yourself
(terminal output, system snapshots such as `uname -a` or `docker info`) can contain the repository path,
host and user names, Docker IDs and network addresses. Read every file before you attach it, replace
private values with placeholders such as `<host>` and `<repository>` (as the second reference run did; see
its [README](results/reference/2026-11-29-amd-ryzen-7-h-255/README.md)), and do not publish a
`results/local/` directory unread. Stopping other projects' containers before a run keeps their names
out of the results and their load out of the measurements.

## Changing an implementation

1. Change the code and its tests; run `make test-<backend>`.
2. If the contract changed, export the spec (`make <backend>-openapi`, or `make openapi` for Go) and run
   `make contracts-check`.
3. Run `make parity` and `make e2e ONLY=<backend>` against the production images (`make up`).
4. For a change that can affect performance, include a full-mode run (`make research MODE=full`) and
   describe the change and its effect in the pull request.

## Adding a backend

A new stack needs, in `backend-<name>/`: the three endpoints with the same contract and error format, a
framework-free domain with the same rules and rounding policy, tests that cover the cases listed in
[docs/functional-testing.md](docs/functional-testing.md), an in-process harness with the protocol in
[benchmarks/README.md](benchmarks/README.md), a `Dockerfile` with `dev`, `prod` and `bench` targets, a
development setup (its own `compose.yaml`; Go and NestJS run on the host for development and keep only their test
containers in the root `compose.yaml`), and a README that explains the choice of framework and decimal type. It
then joins the root `compose.yaml`, the `Makefile`, `tools/backends.mjs`, `tools/contracts-check.mjs` and
`benchmarks/suites/*.mjs`; the existing backends show each step. The charts use a fixed eight-colour
palette, so a ninth backend needs small multiples or a palette decision first.
