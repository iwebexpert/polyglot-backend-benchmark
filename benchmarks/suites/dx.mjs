// Developer-experience metrics that can be measured objectively.
//   runCode  (every run, seconds): lines of code by layer (cloc), build configuration
//            files, direct production dependencies.
//   runBuild (make benchmark-build, minutes): clean build, rebuild after a domain edit
//            and test suite in a fresh SDK container with warm dependency caches, and the
//            third-party packages that ship. Source files on the host are never modified:
//            the backend is copied into the container and the copy is edited.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { docker, dockerOk } from '../lib/docker.mjs';
import { waitForQuiet } from '../lib/quiet.mjs';
import { summary } from '../lib/stats.mjs';
import { BACKENDS, CLOC_IMAGE } from './common.mjs';

const LANGUAGES = new Set(['Go', 'TypeScript', 'C#', 'Kotlin', 'Rust', 'Java', 'PHP', 'Python']);

const CATEGORIES = {
  go: [[/_test\.go$/, 'tests'], [/\/cmd\/bench\//, 'bench'], [/\/internal\/mortgage\//, 'domain'], [/\/internal\/store\//, 'store'], [/\/internal\/api\//, 'api'], [/\/cmd\/server\//, 'entry']],
  nest: [[/(\.spec\.ts$|\/test\/)/, 'tests'], [/\/bench\//, 'bench'], [/\/src\/mortgage\//, 'domain'], [/\/src\/programs\.store\.ts$/, 'store'], [/\/src\/api\//, 'api'], [/\/src\/(main|app|app\.module)\.ts$/, 'entry']],
  dotnet: [[/\/tests\//, 'tests'], [/\/bench\//, 'bench'], [/\/MortgageLab\.Domain\//, 'domain'], [/ProgramStore\.cs$/, 'store'], [/\/Program\.cs$/, 'entry'], [/\/MortgageLab\.Api\//, 'api']],
  kotlin: [[/\/src\/test\//, 'tests'], [/\/src\/bench\//, 'bench'], [/\/domain\//, 'domain'], [/\/store\//, 'store'], [/MortgageLabApplication\.kt$/, 'entry'], [/\/api\//, 'api']],
  rust: [[/\/tests\//, 'tests'], [/\/src\/bin\//, 'bench'], [/\/src\/domain\//, 'domain'], [/\/src\/store\.rs$/, 'store'], [/\/src\/(main|lib)\.rs$/, 'entry'], [/\/src\/api\//, 'api']],
  java: [[/\/src\/test\//, 'tests'], [/\/src\/bench\//, 'bench'], [/\/domain\//, 'domain'], [/\/store\//, 'store'], [/\/src\/main\/java\/mortgagelab\/[^/]+\.java$/, 'entry'], [/\/api\//, 'api']],
  php: [[/\/tests\//, 'tests'], [/\/bench\//, 'bench'], [/\/src\/Domain\//, 'domain'], [/\/src\/Store\//, 'store'], [/(\/src\/Kernel\.php|\/public\/index\.php|\/bin\/console)$/, 'entry'], [/\/src\/Api\//, 'api']],
  python: [[/\/tests\//, 'tests'], [/\/bench\//, 'bench'], [/\/src\/mortgage_lab\/domain\//, 'domain'], [/\/src\/mortgage_lab\/store\.py$/, 'store'], [/\/src\/mortgage_lab\/(main|__init__|__main__)\.py$/, 'entry'], [/\/src\/mortgage_lab\/api\//, 'api']],
};

const BUILD_FILES = {
  go: ['go.mod'],
  nest: ['package.json', 'tsconfig.json', 'tsconfig.build.json', 'nest-cli.json', 'vitest.config.ts', '.oxlintrc.json'],
  dotnet: ['MortgageLab.slnx', 'Directory.Build.props', 'src/MortgageLab.Api/MortgageLab.Api.csproj', 'src/MortgageLab.Domain/MortgageLab.Domain.csproj', 'tests/MortgageLab.Tests/MortgageLab.Tests.csproj'],
  kotlin: ['settings.gradle.kts', 'build.gradle.kts', 'src/main/resources/application.yaml'],
  rust: ['Cargo.toml'],
  java: ['settings.gradle.kts', 'build.gradle.kts', 'src/main/resources/application.yaml'],
  php: ['composer.json', 'config/services.yaml', 'config/routes.yaml', 'config/bundles.php', 'config/packages/framework.yaml', 'config/packages/nelmio_api_doc.yaml', 'phpunit.dist.xml', 'phpstan.dist.neon', '.php-cs-fixer.dist.php'],
  python: ['pyproject.toml'],
};

// Fresh container per repetition. "prepare" downloads dependencies (not timed) and
// leaves no build daemon running, so the first build is cold; the rebuild after an
// edit then reuses whatever daemon the tool keeps, as it would during development.
const RECIPES = {
  go: {
    image: 'golang:1.27.4',
    cache: 'mortgage-lab-bench-go-modules:/go/pkg/mod',
    exclude: [],
    prepare: 'go mod download',
    build: 'go build -o /tmp/server ./cmd/server',
    edit: 'internal/mortgage/rules.go',
    test: 'go test -count=1 ./...',
    shipped: 'go version -m /tmp/server | grep -c "^[[:space:]]*dep"',
  },
  nest: {
    image: 'node:24.22.3-trixie-slim',
    cache: 'mortgage-lab-bench-npm:/root/.npm',
    exclude: ['node_modules', 'dist', 'dist-bench', '*.tsbuildinfo'],
    prepare: 'npm ci --no-audit --no-fund --prefer-offline --loglevel=error',
    build: 'npx nest build',
    edit: 'src/mortgage/rules.ts',
    test: 'npx vitest run',
    shipped: 'npm ls --omit=dev --all --parseable 2>/dev/null | tail -n +2 | sort -u | wc -l',
  },
  dotnet: {
    image: 'mcr.microsoft.com/dotnet/sdk:10.0.404',
    cache: 'mortgage-lab-bench-nuget:/root/.nuget/packages',
    env: ['DOTNET_CLI_TELEMETRY_OPTOUT=1', 'DOTNET_NOLOGO=1'],
    exclude: ['artifacts', 'bin', 'obj'],
    prepare: 'dotnet restore && dotnet build-server shutdown',
    build: 'dotnet build src/MortgageLab.Api -c Release --no-restore',
    edit: 'src/MortgageLab.Domain/Rules.cs',
    test: 'dotnet test --no-restore',
    shipped: 'dotnet list src/MortgageLab.Api package --include-transitive | grep -cE "^[[:space:]]+> "',
  },
  kotlin: {
    image: 'gradle:9.9.1-jdk25-noble@sha256:f08dd054e21b26be04f62b10899dcd3e61990bf30e592a7927373aa873e40a90',
    cache: 'mortgage-lab-bench-gradle:/home/gradle/.gradle',
    env: ['GRADLE_USER_HOME=/home/gradle/.gradle', 'GRADLE_OPTS=-Dorg.gradle.welcome=never'],
    exclude: ['build', '.gradle', '.kotlin'],
    prepare: 'gradle dependencies --no-daemon --quiet > /dev/null',
    build: 'gradle bootJar --quiet',
    edit: 'src/main/kotlin/mortgagelab/domain/Rules.kt',
    test: 'gradle test --quiet',
    shipped: 'jar tf build/libs/mortgagelab-0.1.0.jar | grep -c "^BOOT-INF/lib/.*\\.jar$"',
  },
  rust: {
    image: 'rust:1.100.0-trixie',
    cache: 'mortgage-lab-bench-cargo:/usr/local/cargo/registry',
    exclude: ['target'],
    prepare: 'cargo fetch --locked',
    build: 'cargo build --release --locked',
    edit: 'src/domain/rules.rs',
    test: 'cargo test --locked',
    shipped: 'cargo tree --locked -e normal --prefix none --no-dedupe | sed "s/ (\\*)//" | sort -u | grep -vc "^mortgage-lab "',
  },
  java: {
    image: 'gradle:9.9.1-jdk25-noble@sha256:f08dd054e21b26be04f62b10899dcd3e61990bf30e592a7927373aa873e40a90',
    cache: 'mortgage-lab-bench-gradle-java:/home/gradle/.gradle',
    env: ['GRADLE_USER_HOME=/home/gradle/.gradle', 'GRADLE_OPTS=-Dorg.gradle.welcome=never'],
    exclude: ['build', '.gradle'],
    prepare: 'gradle dependencies --no-daemon --quiet > /dev/null',
    build: 'gradle bootJar --quiet',
    edit: 'src/main/java/mortgagelab/domain/Rules.java',
    test: 'gradle test -x spotlessCheck --quiet', // the format check is a lint, like Rust's fmt/clippy (not timed there either)
    shipped: 'jar tf build/libs/mortgagelab-0.1.0.jar | grep -c "^BOOT-INF/lib/.*\\.jar$"',
  },
  php: {
    image: 'mortgage-lab/php-dev:local', // backend-php's dev target: FrankenPHP's PHP with apcu and bcmath, Composer (make benchmark-build builds it)
    cache: 'mortgage-lab-bench-composer:/var/cache/composer',
    exclude: ['vendor', 'var', '.phpunit.cache', '.php-cs-fixer.cache'],
    prepare: 'composer install --no-interaction --no-progress',
    // PHP compiles nothing ahead of time: the production "build" is the autoloader and the warmed cache.
    build: 'composer dump-autoload --classmap-authoritative --no-dev && APP_ENV=prod APP_DEBUG=0 php bin/console cache:clear',
    edit: 'src/Domain/Rules.php',
    test: 'composer dump-autoload --quiet && vendor/bin/phpunit', // the build removed the dev autoloader; lint and PHPStan are gates, not timed
    shipped: 'composer show --locked --no-dev --name-only | wc -l',
  },
  python: {
    image: 'ghcr.io/astral-sh/uv:0.13.8-python3.14-trixie-slim',
    cache: 'mortgage-lab-bench-uv:/root/.cache/uv',
    env: ['UV_LINK_MODE=copy', 'UV_PYTHON_DOWNLOADS=never'],
    exclude: ['.venv', '__pycache__', '.mypy_cache', '.ruff_cache', '.pytest_cache'],
    prepare: 'uv sync --locked --no-install-project',
    build: 'UV_PROJECT_ENVIRONMENT=/tmp/prod uv sync --locked --no-dev --no-editable --compile-bytecode',
    edit: 'src/mortgage_lab/domain/rules.py',
    comment: '#',
    test: 'uv run --locked pytest',
    shipped: 'ls -d /tmp/prod/lib/python3.*/site-packages/*.dist-info | grep -vc /mortgage_lab-',
  },
};

const SCRIPT = `set -e
mkdir -p /work
cd /src && tar $EXCLUDES -cf - . | (cd /work && tar -xf -)
cd /work
now() { date +%s%N; }
step() { name=$1; shift; a=$(now); if ! sh -c "$1" > /tmp/$name.log 2>&1; then echo "FAILED $name"; tail -40 /tmp/$name.log; exit 1; fi; b=$(now); echo "$name $(( (b - a) / 1000000 ))"; }
sh -c "$PREPARE" > /tmp/prepare.log 2>&1 || { echo "FAILED prepare"; tail -40 /tmp/prepare.log; exit 1; }
step cold_build "$BUILD"
echo "$COMMENT edited by the build-time benchmark" >> "$EDIT"
step incremental_build "$BUILD"
step test "$TEST"
echo "shipped_packages $(sh -c "$SHIPPED")"
`;

export async function runCode(ctx) {
  const result = { cloc: null, backends: {} };
  const loc = await linesOfCode(ctx);
  result.cloc = ctx.hostRepo ? (await dockerOk(['run', '--rm', CLOC_IMAGE, '--version'])).trim() : null;
  for (const b of ctx.config.backends) {
    result.backends[b] = { linesOfCode: loc[b], buildFiles: buildFiles(ctx, b), directDependencies: directDependencies(ctx, b) };
  }
  ctx.save('code', result);
  return result;
}

export async function runBuild(ctx) {
  const reps = ctx.config.build?.repetitions ?? 1;
  const result = { repetitions: reps, backends: {} };
  if (!ctx.hostRepo) {
    ctx.log('HOST_REPO is not set: build times need make (it passes the host path for bind mounts)');
    return result;
  }
  for (const b of ctx.config.backends) {
    const r = RECIPES[b];
    await docker(['pull', '--quiet', r.image]);
    const runs = [];
    for (let rep = 1; rep <= reps; rep++) {
      const quiet = await waitForQuiet(ctx, `build ${b}`);
      const env = { EXCLUDES: r.exclude.map((e) => `--exclude=${e}`).join(' '), PREPARE: r.prepare, BUILD: r.build, EDIT: r.edit, COMMENT: r.comment ?? '//', TEST: r.test, SHIPPED: r.shipped };
      const out = await dockerOk([
        'run', '--rm', ...limitsFor(ctx),
        '-v', `${ctx.hostRepo}/${BACKENDS[b].dir}:/src:ro`, '-v', r.cache,
        ...(r.env ?? []).flatMap((e) => ['-e', e]),
        ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
        '--entrypoint', 'sh', r.image, '-c', SCRIPT,
      ]);
      const values = Object.fromEntries(out.trim().split('\n').map((l) => l.split(' ')).filter((p) => p.length === 2).map(([k, v]) => [k, Number(v)]));
      runs.push({ ...values, foreignCpuCores: quiet.foreignCpuCores });
      ctx.log(`build ${b}: clean build ${values.cold_build} ms, rebuild ${values.incremental_build} ms, tests ${values.test} ms, shipped packages ${values.shipped_packages}`);
    }
    result.backends[b] = {
      image: r.image,
      coldBuildMs: summary(runs.map((x) => x.cold_build)),
      incrementalBuildMs: summary(runs.map((x) => x.incremental_build)),
      testMs: summary(runs.map((x) => x.test)),
      shippedPackages: runs.at(-1).shipped_packages,
      commands: { build: r.build, test: r.test },
    };
    ctx.save('build', result);
  }
  return result;
}

// Builds and tests run on the same vCPUs and memory as the compute benchmark.
const limitsFor = (ctx) => ['--cpuset-cpus', ctx.layout.compute.cpuset, '--memory', '4g'];

async function linesOfCode(ctx) {
  if (!ctx.hostRepo) return {};
  await dockerOk(['build', '--quiet', '-t', CLOC_IMAGE, '-f', `${ctx.repo}benchmarks/images/cloc.Dockerfile`, `${ctx.repo}benchmarks/images`]);
  const dirs = Object.values(BACKENDS).map((x) => x.dir);
  const json = JSON.parse(
    await dockerOk(['run', '--rm', '-v', `${ctx.hostRepo}:/repo:ro`, '-w', '/repo', CLOC_IMAGE, '--by-file', '--json', '--quiet',
      '--exclude-dir=node_modules,dist,dist-bench,artifacts,build,.gradle,.kotlin,bin,obj,target,vendor,var,.venv,__pycache__,.mypy_cache,.ruff_cache,.pytest_cache', ...dirs]),
  );
  const result = {};
  for (const [file, v] of Object.entries(json)) {
    if (!v.language || !LANGUAGES.has(v.language)) continue;
    const backend = Object.keys(BACKENDS).find((b) => file.startsWith(`${BACKENDS[b].dir}/`));
    if (!backend) continue;
    const category = CATEGORIES[backend].find(([re]) => re.test(`/${file}`))?.[1] ?? 'other';
    const entry = (result[backend] ??= { domain: 0, api: 0, store: 0, entry: 0, tests: 0, bench: 0, other: 0, files: {} });
    entry[category] += v.code;
    entry.files[file] = { category, code: v.code, comment: v.comment };
  }
  for (const e of Object.values(result)) e.main = e.domain + e.api + e.store + e.entry;
  return result;
}

function buildFiles(ctx, b) {
  const files = BUILD_FILES[b].filter((f) => existsSync(join(ctx.repo, BACKENDS[b].dir, f)));
  const lines = files.reduce((n, f) => n + readFileSync(join(ctx.repo, BACKENDS[b].dir, f), 'utf8').split('\n').filter((l) => l.trim()).length, 0);
  return { files, count: files.length, nonBlankLines: lines };
}

function directDependencies(ctx, b) {
  const read = (f) => readFileSync(join(ctx.repo, BACKENDS[b].dir, f), 'utf8');
  if (b === 'go') {
    const block = read('go.mod').match(/require \(([\s\S]*?)\)/)?.[1] ?? '';
    return block.split('\n').map((l) => l.trim()).filter((l) => l && !l.includes('// indirect')).map((l) => l.split(/\s+/).slice(0, 2).join('@'));
  }
  if (b === 'nest') return Object.entries(JSON.parse(read('package.json')).dependencies).map(([n, v]) => `${n}@${v}`);
  if (b === 'dotnet') {
    return ['src/MortgageLab.Api/MortgageLab.Api.csproj', 'src/MortgageLab.Domain/MortgageLab.Domain.csproj']
      .flatMap((f) => [...read(f).matchAll(/PackageReference Include="([^"]+)" Version="([^"]+)"/g)].map((m) => `${m[1]}@${m[2]}`));
  }
  if (b === 'rust') {
    const section = read('Cargo.toml').match(/\[dependencies\]\n([\s\S]*?)(?:\n\[|$)/)?.[1] ?? '';
    return section.split('\n').map((l) => l.match(/^([\w-]+)\s*=\s*(?:"([^"]+)"|\{[^}]*version\s*=\s*"([^"]+)")/)).filter(Boolean).map((m) => `${m[1]}@${m[2] ?? m[3]}`);
  }
  if (b === 'python') {
    const list = read('pyproject.toml').match(/^dependencies = \[([\s\S]*?)^\]/m)?.[1] ?? '';
    return [...list.matchAll(/"([^"=\s]+)==([^"]+)"/g)].map((m) => `${m[1]}@${m[2]}`);
  }
  if (b === 'php') {
    return Object.entries(JSON.parse(read('composer.json')).require ?? {}).filter(([n]) => n !== 'php' && !n.startsWith('ext-')).map(([n, v]) => `${n}@${v}`);
  }
  return [...read('build.gradle.kts').matchAll(/^\s*(?:implementation|runtimeOnly|api)\("([^"]+)"\)/gm)].map((m) => m[1]);
}
