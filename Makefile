# Polyglot Backend Benchmark: the Mortgage Lab demo API in eight backend stacks, one frontend, and the
# research around them.
#
# Everything in the first three sections needs only Docker (with Compose) and make.
#
#   make up                  eight production backends + frontend  http://localhost:5173
#   make switch BACKEND=x    point the frontend at go | nest | dotnet | kotlin | rust | java | php | python
#   make test                unit tests, contract check, differential test, browser E2E
#   make benchmark           measurements (MODE=quick: fast check, ~65 s; MODE=full: performance comparison, five passes, ~4.4 h) + report
#   make research            images + functional checks + benchmark, timed separately
#
# Backends: Go :8888, NestJS :3000, .NET :8082, Kotlin :8083, Rust :8084, Java :8085, PHP :8086,
# Python :8087 (the same ports in Docker and in the development setups below, so run one or the other).

BACKEND ?= go
N ?= 3000
SEED ?= 42
MODE ?= quick
ALL_BACKENDS := go nest dotnet kotlin rust java php python

COMPOSE := docker compose
TOOLS := $(COMPOSE) --profile tools run --rm -T
TOOLBOX := $(TOOLS) toolbox tools/with-deps.sh
DOTNET := $(COMPOSE) -f backend-dotnet/compose.yaml
KOTLIN := $(COMPOSE) -f backend-kotlin/compose.yaml
RUST := $(COMPOSE) -f backend-rust/compose.yaml
JAVA := $(COMPOSE) -f backend-java/compose.yaml
PHP := $(COMPOSE) -f backend-php/compose.yaml
PYTHON := $(COMPOSE) -f backend-python/compose.yaml
BENCH := HOST_REPO="$(CURDIR)" HOST_INFO="$$(sh benchmarks/host-info.sh)" $(COMPOSE) --profile bench run --rm -T bench

# LOCAL=1 runs the cross-backend checks with the host's Node.js against whatever
# listens on the eight ports (for example the development servers) instead of Docker.
ifeq ($(LOCAL),1)
CHECK_RUN :=
CHECK_DEPS := node_modules
else
CHECK_RUN := $(TOOLBOX)
CHECK_DEPS := up
endif

.PHONY: help up switch down logs ps \
	test test-unit test-go test-nest test-dotnet test-kotlin test-rust test-java test-php test-python contracts-check parity e2e \
	images research research-functional benchmark benchmark-build \
	report report-reference compare screenshots \
	go run go-test openapi nest nest-test nest-openapi web contracts demo openapi-all test-all \
	dotnet dotnet-up dotnet-logs dotnet-down dotnet-restart dotnet-test dotnet-openapi dotnet-prod \
	kotlin kotlin-up kotlin-logs kotlin-down kotlin-restart kotlin-test kotlin-openapi kotlin-prod \
	rust rust-up rust-logs rust-down rust-restart rust-test rust-openapi rust-prod \
	java java-up java-logs java-down java-restart java-test java-openapi java-prod \
	php php-up php-logs php-down php-restart php-test php-openapi php-prod \
	python python-up python-logs python-down python-restart python-test python-openapi python-prod

help: ## List the targets
	@grep -E '^[a-z][a-zA-Z0-9 _-]*:.*## ' $(MAKEFILE_LIST) | sed -E 's/:.*## /\t/' | awk -F'\t' '{printf "  %-28s %s\n", $$1, $$2}'

# --- Run the application (Docker) ------------------------------------------------

up: ## Build and start the eight production backends and the frontend (BACKEND=go by default)
	BACKEND=$(BACKEND) $(COMPOSE) up -d --build $(ALL_BACKENDS) web
	@echo "Frontend http://localhost:5173 (backend: $(BACKEND))  API docs: http://localhost:{8888,3000,8082,8083,8084,8085,8086,8087}/docs"

switch: ## Point the frontend at another backend: make switch BACKEND=rust
	BACKEND=$(BACKEND) $(COMPOSE) up -d web

down: ## Stop and remove the containers started by this compose file (volumes stay)
	$(COMPOSE) --profile tools --profile bench down

logs: ## Follow the logs of the running containers
	$(COMPOSE) logs -f

ps: ## Show the running containers
	$(COMPOSE) ps

# --- Functional tests (Docker) ---------------------------------------------------

test: test-unit contracts-check parity e2e ## All functional checks: unit/API tests, contracts, differential test, E2E

test-unit: test-go test-nest test-dotnet test-kotlin test-rust test-java test-php test-python ## Unit and API tests of all eight backends, in containers

test-go: ## Go: vet and tests with the race detector
	$(TOOLS) go-tools sh -c 'go vet ./... && go test -race -count=1 ./...'

test-nest: ## NestJS: type check, lint and tests
	$(TOOLS) nest-tools sh -c 'npm ci --no-audit --no-fund --loglevel=error && npm run typecheck && npm run lint && npm test'

test-dotnet: ## .NET: build and tests
	$(DOTNET) run --rm -T tools dotnet test

test-kotlin: ## Kotlin: build and tests
	$(KOTLIN) run --rm -T tools gradle test

test-rust: ## Rust: formatting, Clippy (pedantic, warnings are errors) and tests
	$(RUST) run --rm -T tools sh -c 'cargo fmt --check && cargo clippy --all-targets --quiet -- -D warnings && cargo test'

test-java: ## Java: compile with warnings as errors, format check (google-java-format) and tests
	$(JAVA) run --rm -T tools gradle test

test-php: ## PHP: PHP-CS-Fixer check, PHPStan (level max) and PHPUnit
	$(PHP) run --rm -T tools composer test

test-python: ## Python: Ruff (format and lint), mypy --strict and pytest
	$(PYTHON) run --rm -T tools

contracts-check: $(if $(LOCAL),node_modules,) ## TS types and Zod schemas from the eight specs must match (no servers needed)
	$(CHECK_RUN) npm run contracts -w tools

parity: $(CHECK_DEPS) ## Identical random requests to the eight backends, checked against an exact oracle: N=3000 SEED=42
	$(CHECK_RUN) npm run parity -w tools -- $(N) $(SEED)

e2e: $(CHECK_DEPS) ## Browser scenario of the frontend on each backend: ONLY="go rust"
	$(CHECK_RUN) npm run e2e -w tools -- $(or $(ONLY),$(ALL_BACKENDS))

# --- Research (Docker) -------------------------------------------------------------
# Results go to results/local/<timestamp>-<mode>-<arch>/ (ignored by git); results/reference/
# holds the published run and is never overwritten.

STAMP := $(shell date -u +%Y%m%d-%H%M%S)
RUN_DIR := $(or $(OUT),results/local/$(STAMP)-$(MODE)-$(shell uname -m))
FUNCTIONAL := $(RUN_DIR)/functional
# The benchmark runner, with host activity recorded and sleep prevented on macOS (benchmarks/host-monitor.sh).
BENCH_RUN = HOST_REPO="$(CURDIR)" HOST_INFO="$$(sh benchmarks/host-info.sh)" sh benchmarks/host-monitor.sh $(RUN_DIR) $(COMPOSE) --profile bench run --rm -T bench
# Runs a check with its output in a log file; on failure shows the end of the log.
LOGGED = > $(FUNCTIONAL)/$(1).log 2>&1 || { tail -40 $(FUNCTIONAL)/$(1).log; exit 1; }

images: ## Build every image: production backends, frontend, benchmark harnesses, benchmark runner
	$(COMPOSE) build $(ALL_BACKENDS) web
	for b in $(ALL_BACKENDS); do docker build --quiet --target bench -t mortgage-lab/$$b-bench:local backend-$$b > /dev/null || exit 1; done
	@# The runner rarely changes: keep the existing image if the registry cannot be reached.
	$(COMPOSE) --profile bench build bench || docker image inspect mortgage-lab/bench-runner:local > /dev/null

research: ## Images, functional checks and benchmark, each timed on its own (MODE=quick|full)
	@mkdir -p $(FUNCTIONAL)
	@echo "research: results in $(RUN_DIR)"
	@s=$$(date +%s) && $(MAKE) --no-print-directory images && t=$$(date +%s) && \
	  $(MAKE) --no-print-directory research-functional OUT=$(RUN_DIR) && u=$$(date +%s) && \
	  printf '{"imagesSeconds": %s, "functionalSeconds": %s}\n' $$((t - s)) $$((u - t)) > $(RUN_DIR)/timing.json
	$(COMPOSE) stop $(ALL_BACKENDS) web
	$(BENCH_RUN) node benchmarks/run.mjs --mode $(MODE) $(if $(PASSES),--passes $(PASSES),) --out $(RUN_DIR)
	$(BENCH) node benchmarks/report.mjs $(RUN_DIR)

research-functional: up ## Functional checks with logs and JSON in $(OUT)/functional
	@mkdir -p $(FUNCTIONAL)
	$(TOOLS) go-tools sh -c 'go vet ./... && go test -race -count=1 -v ./...' $(call LOGGED,unit-go)
	$(TOOLS) nest-tools sh -c 'npm ci --no-audit --no-fund --loglevel=error && npm run typecheck && npm run lint && npm test' $(call LOGGED,unit-nest)
	$(DOTNET) run --rm -T tools dotnet test $(call LOGGED,unit-dotnet)
	$(KOTLIN) run --rm -T tools sh -c 'gradle test && cat build/test-results/test/TEST-*.xml | grep -o "tests=\"[0-9]*\" skipped=\"[0-9]*\" failures=\"[0-9]*\" errors=\"[0-9]*\""' $(call LOGGED,unit-kotlin)
	$(RUST) run --rm -T tools sh -c 'cargo fmt --check && cargo clippy --all-targets --quiet -- -D warnings && cargo test' $(call LOGGED,unit-rust)
	$(JAVA) run --rm -T tools sh -c 'gradle test && cat build/test-results/test/TEST-*.xml | grep -o "tests=\"[0-9]*\" skipped=\"[0-9]*\" failures=\"[0-9]*\" errors=\"[0-9]*\""' $(call LOGGED,unit-java)
	$(PHP) run --rm -T tools composer test $(call LOGGED,unit-php)
	$(PYTHON) run --rm -T tools $(call LOGGED,unit-python)
	$(TOOLBOX) npm run contracts -w tools -- --json /repo/$(FUNCTIONAL)/contracts.json $(call LOGGED,contracts)
	$(TOOLBOX) npm run parity -w tools -- 3000 42 --json /repo/$(FUNCTIONAL)/parity-1.json $(call LOGGED,parity-1)
	$(TOOLBOX) npm run parity -w tools -- 20000 2026 --json /repo/$(FUNCTIONAL)/parity-2.json $(call LOGGED,parity-2)
	$(TOOLBOX) npm run parity -w tools -- 20000 7 --json /repo/$(FUNCTIONAL)/parity-3.json $(call LOGGED,parity-3)
	$(TOOLBOX) npm run e2e -w tools -- --json /repo/$(FUNCTIONAL)/e2e.json $(call LOGGED,e2e)
	@echo "functional checks passed: $(FUNCTIONAL)"

benchmark: images ## Measurements and report: MODE=quick (default, fast check, ~65 s) or MODE=full (performance comparison, five passes at 1 and 2 vCPUs, ~4.4 h; rerun with the same OUT=<dir> to resume)
	$(BENCH_RUN) node benchmarks/run.mjs --mode $(MODE) $(if $(PASSES),--passes $(PASSES),) --out $(RUN_DIR)
	$(BENCH) node benchmarks/report.mjs $(RUN_DIR)

benchmark-build: ## Clean build, rebuild and test-suite times per stack (a few minutes; OUT=<run dir> adds them to a run)
	@# PHP's SDK is its development image: no public image has the extensions it needs.
	docker build --quiet --target dev -t mortgage-lab/php-dev:local backend-php > /dev/null
	$(BENCH) node benchmarks/run.mjs build --mode $(MODE) --out $(RUN_DIR)
	$(BENCH) node benchmarks/report.mjs $(RUN_DIR)

report: ## Regenerate tables and charts of a results directory: make report RESULTS=results/local/...
	$(BENCH) node benchmarks/report.mjs $(or $(RESULTS),latest)

report-reference: ## Regenerate docs/results*.md, docs/images, docs/platforms.md, docs/warm-up.md, the pairs and the README summary from results/reference
	$(BENCH) node benchmarks/report.mjs references --publish
	$(BENCH) node benchmarks/platforms.mjs
	$(BENCH) node benchmarks/warmup.mjs

compare: ## Compare a local run with the reference run: make compare RESULTS=results/local/...
	$(BENCH) node benchmarks/compare.mjs $(or $(RESULTS),latest)

screenshots: up ## Screenshots of the frontend and Scalar for the README (docs/images)
	$(TOOLBOX) node tools/screenshots.mjs

# --- Development without Docker (needs Go 1.27+ and Node.js 24+) ---------------

run go: ## Go API with go run (docs at /docs)
	cd backend-go && go run ./cmd/server

go-test: ## Go tests on the host, with the race detector
	cd backend-go && go vet ./... && go test -race ./...

openapi: ## Export backend-go/openapi.yaml, the reference contract
	cd backend-go && go run ./cmd/server openapi > openapi.yaml.tmp && mv openapi.yaml.tmp openapi.yaml

nest: backend-nest/node_modules ## NestJS API in watch mode
	cd backend-nest && npm run start:dev

nest-test: backend-nest/node_modules ## NestJS type check, lint and tests on the host
	cd backend-nest && npm run typecheck && npm run lint && npm test

nest-openapi: backend-nest/node_modules ## Export backend-nest/openapi.json
	cd backend-nest && npm run openapi

backend-nest/node_modules: backend-nest/package-lock.json
	cd backend-nest && npm ci --no-fund --no-audit
	touch backend-nest/node_modules

web: node_modules ## Frontend dev server on the host: make web BACKEND=go|nest|...|python (or API_URL=...)
	API_URL=$(or $(API_URL),$(URL_$(BACKEND))) npm run dev -w frontend

URL_go := http://localhost:8888
URL_nest := http://localhost:3000
URL_dotnet := http://localhost:8082
URL_kotlin := http://localhost:8083
URL_rust := http://localhost:8084
URL_java := http://localhost:8085
URL_php := http://localhost:8086
URL_python := http://localhost:8087

contracts: openapi node_modules ## Regenerate the frontend contract from the Go spec; type-check contracts and frontend
	npm run generate -w contracts
	npm run check -w contracts
	npm run build -w frontend

openapi-all: openapi nest-openapi dotnet-openapi kotlin-openapi rust-openapi java-openapi php-openapi python-openapi ## Export the specs of all eight backends

demo: node_modules ## Show what the generated Zod schemas check; set API_URL to also call a running API
	npm run demo -w contracts

node_modules: package-lock.json
	npm ci --no-fund --no-audit
	touch node_modules

test-all: go-test nest-test dotnet-test kotlin-test rust-test java-test php-test python-test ## Unit tests: Go and NestJS on the host, the others in Docker
	$(MAKE) contracts-check LOCAL=1

# --- .NET development (Docker: no .NET on the host) ------------------------------

dotnet: ## .NET API with hot reload in the foreground (Ctrl+C stops it)
	$(DOTNET) up dev

dotnet-up: ## .NET API with hot reload in the background
	$(DOTNET) up -d dev

dotnet-logs: ## Logs of the background .NET API
	$(DOTNET) logs -f dev

dotnet-down: ## Stop the .NET development containers (volumes stay)
	$(DOTNET) --profile prod down

dotnet-restart: ## Restart the .NET API, e.g. after changing startup code or routes
	$(DOTNET) restart dev

dotnet-test: test-dotnet ## Same as test-dotnet

dotnet-openapi: ## Export backend-dotnet/openapi.json
	$(DOTNET) run --rm -T tools sh -c 'dotnet build src/MortgageLab.Api -v q -nologo >&2 && dotnet run --no-build --project src/MortgageLab.Api -- openapi' > backend-dotnet/openapi.json.tmp
	mv backend-dotnet/openapi.json.tmp backend-dotnet/openapi.json

dotnet-prod: ## Production image of the .NET API on port 8082 (stop the dev API first)
	$(DOTNET) --profile prod up --build prod

# --- Kotlin development (Docker: no JDK, Kotlin or Gradle on the host) -----------

kotlin: ## Kotlin API with automatic restart in the foreground (Ctrl+C stops it)
	$(KOTLIN) up dev

kotlin-up: ## Kotlin API with automatic restart in the background
	$(KOTLIN) up -d dev

kotlin-logs: ## Logs of the background Kotlin API
	$(KOTLIN) logs -f dev

kotlin-down: ## Stop the Kotlin development containers (volumes stay)
	$(KOTLIN) --profile prod down

kotlin-restart: ## Restart the Kotlin API, e.g. after changing build.gradle.kts
	$(KOTLIN) restart dev

kotlin-test: test-kotlin ## Same as test-kotlin

kotlin-openapi: ## Export backend-kotlin/openapi.json
	$(KOTLIN) run --rm -T tools gradle bootRun --args="openapi openapi.json" --quiet

kotlin-prod: ## Production image of the Kotlin API on port 8083 (stop the dev API first)
	$(KOTLIN) --profile prod up --build prod

# --- Rust development (Docker: no Rust toolchain on the host) ---------------------

rust: ## Rust API (cargo run) in the foreground (Ctrl+C stops it)
	$(RUST) up dev

rust-up: ## Rust API in the background
	$(RUST) up -d dev

rust-logs: ## Logs of the background Rust API
	$(RUST) logs -f dev

rust-down: ## Stop the Rust development containers (volumes stay)
	$(RUST) --profile prod down

rust-restart: ## Recompile and restart the Rust API after a change (incremental build)
	$(RUST) restart dev

rust-test: test-rust ## Same as test-rust

rust-openapi: ## Export backend-rust/openapi.json
	$(RUST) run --rm -T tools cargo run --quiet -- openapi > backend-rust/openapi.json.tmp
	mv backend-rust/openapi.json.tmp backend-rust/openapi.json

rust-prod: ## Production image of the Rust API on port 8084 (stop the dev API first)
	$(RUST) --profile prod up --build prod

# --- Java development (Docker: no JDK or Gradle on the host) --------------------------

java: ## Java API with automatic restart in the foreground (Ctrl+C stops it)
	$(JAVA) up dev

java-up: ## Java API with automatic restart in the background
	$(JAVA) up -d dev

java-logs: ## Logs of the background Java API
	$(JAVA) logs -f dev

java-down: ## Stop the Java development containers (volumes stay)
	$(JAVA) --profile prod down

java-restart: ## Restart the Java API, e.g. after changing build.gradle.kts
	$(JAVA) restart dev

java-test: test-java ## Same as test-java

java-openapi: ## Export backend-java/openapi.json
	$(JAVA) run --rm -T tools gradle bootRun --args="openapi openapi.json" --quiet

java-prod: ## Production image of the Java API on port 8085 (stop the dev API first)
	$(JAVA) --profile prod up --build prod

# --- PHP development (Docker: no PHP or Composer on the host) -------------------------

php: ## PHP API (FrankenPHP worker mode, reloads on change) in the foreground (Ctrl+C stops it)
	$(PHP) up dev

php-up: ## PHP API in the background
	$(PHP) up -d dev

php-logs: ## Logs of the background PHP API
	$(PHP) logs -f dev

php-down: ## Stop the PHP development containers (volumes stay)
	$(PHP) --profile prod down

php-restart: ## Restart the PHP API, e.g. after changing composer.json
	$(PHP) restart dev

php-test: test-php ## Same as test-php

php-openapi: ## Export backend-php/openapi.json
	$(PHP) run --rm -T tools php bin/console app:openapi > backend-php/openapi.json.tmp
	mv backend-php/openapi.json.tmp backend-php/openapi.json

php-prod: ## Production image of the PHP API on port 8086 (stop the dev API first)
	$(PHP) --profile prod up --build prod

# --- Python development (Docker: no Python or uv on the host) -------------------------

python: ## Python API (fastapi dev, auto-reload) in the foreground (Ctrl+C stops it)
	$(PYTHON) up dev

python-up: ## Python API in the background
	$(PYTHON) up -d dev

python-logs: ## Logs of the background Python API
	$(PYTHON) logs -f dev

python-down: ## Stop the Python development containers (volumes stay)
	$(PYTHON) --profile prod down

python-restart: ## Restart the Python API, e.g. after changing pyproject.toml
	$(PYTHON) restart dev

python-test: test-python ## Same as test-python

python-openapi: ## Export backend-python/openapi.json
	$(PYTHON) run --rm -T tools python -m mortgage_lab openapi openapi.json

python-prod: ## Production image of the Python API on port 8087 (stop the dev API first)
	$(PYTHON) --profile prod up --build prod
