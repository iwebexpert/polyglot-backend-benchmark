// Benchmark runner. Runs inside the `bench` container of the root compose.yaml
// (Node.js + Docker CLI) and drives sibling containers through the Docker socket.
//
//   node benchmarks/run.mjs [suite...] [--mode quick|full] [--backends go,rust] [--passes n] [--out <dir>]
//
// Suites: http, compute, footprint, code (the default set), build (optional, minutes).
// Modes: quick (default: a fast check, about 65 s of measurements) and full (the main mode for
// comparing performance: five passes at 1 and 2 vCPUs, about 4.4 hours); see benchmarks/config/.
// Results go to results/local/<UTC timestamp>-<mode>-<arch>/ unless --out is given; a directory
// under results/reference/ is never written into twice. A full run interrupted between passes
// resumes when the same command is run again with the same --out: finished passes are kept.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { api } from './lib/docker.mjs';
import { runCompute } from './suites/compute.mjs';
import { runBuild, runCode } from './suites/dx.mjs';
import { runEnv } from './suites/env.mjs';
import { runFootprint } from './suites/footprint.mjs';
import { mergeCompute, mergePasses, passOrders } from './lib/passes.mjs';
import { runHttp } from './suites/http.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args.splice(i, 2)[1] : fallback;
};
const mode = option('mode', 'quick');
const outOption = option('out');
const onlyBackends = option('backends'); // comma-separated subset of the mode's backends
const passesOption = option('passes'); // number of HTTP passes instead of the mode's (e.g. 1 for a check)
const runners = { http: runHttpPasses, compute: runCompute, footprint: runFootprint, code: runCode, build: runBuild };
const suites = args.length ? args : ['http', 'compute', 'footprint', 'code'];
const unknown = suites.filter((s) => !runners[s]);
if (unknown.length || !existsSync(join(repo, 'benchmarks/config', `${mode}.json`))) {
  console.error(`usage: run.mjs [${Object.keys(runners).join('|')}]... [--mode quick|full] [--backends a,b] [--out dir]`);
  process.exit(2);
}

const config = JSON.parse(readFileSync(join(repo, 'benchmarks/config', `${mode}.json`), 'utf8'));
if (onlyBackends) config.backends = onlyBackends.split(',');
if (passesOption && config.http) config.http.passes = Number(passesOption);
const info = await api('/info');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const out = resolve(repo, outOption ?? join('results/local', `${stamp}-${mode}-${info.Architecture}`));
// Published reference results are never overwritten: a suite may add its file to a
// reference run (e.g. build times after `make research`), never replace one.
const existing = suites.filter((s) => existsSync(join(out, `${s}.json`)));
if (out.startsWith(join(repo, 'results/reference')) && existing.length) {
  console.error(`${relative(repo, out)} already holds ${existing.join(', ')}: published reference results are never overwritten.`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const ctx = {
  repo,
  out,
  mode,
  config,
  layout: cpuLayout(info.NCPU),
  hostRepo: process.env.HOST_REPO, // host path of the repository, only for bind mounts of measurement containers
  quietMs: 0,
  log: (...m) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...m),
  save(name, data) {
    writeFileSync(join(out, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
  },
};

ctx.log(`${mode} mode: ${suites.join(', ')}; Docker VM ${info.NCPU} vCPUs, ${(info.MemTotal / 2 ** 30).toFixed(1)} GiB; results: ${relative(repo, out)}`);
ctx.log(`vCPUs: backend ${ctx.layout.backend[2]} (1-vCPU runs ${ctx.layout.backend[1]}), k6 ${ctx.layout.loadgen}, compute ${ctx.layout.compute.cpuset}`);
for (const warning of ctx.layout.warnings) ctx.log(`WARNING: ${warning}`);

if (!existsSync(join(out, 'environment.json'))) await runEnv(ctx); // the first suite of a run records it
const timing = { mode, suites: {} };
const begin = Date.now();
const passMode = suites.includes('http') && ((config.http?.passes ?? 1) > 1 || Boolean(config.http?.headroom));
for (const suite of suites) {
  if (passMode && suite === 'compute') continue; // one compute run inside every HTTP pass
  const started = Date.now();
  const quietBefore = ctx.quietMs;
  await runners[suite](ctx);
  timing.suites[suite] = { seconds: (Date.now() - started) / 1000, waitingForQuietSeconds: (ctx.quietMs - quietBefore) / 1000 };
}
const previous = existsSync(join(out, 'timing.json')) ? JSON.parse(readFileSync(join(out, 'timing.json'), 'utf8')) : {};
const all = { ...previous.suites, ...timing.suites };
// A resumed run of passes adds its time to the time already spent on the earlier passes.
if (passMode && previous.suites?.http && timing.suites.http) {
  all.http = { seconds: previous.suites.http.seconds + timing.suites.http.seconds, waitingForQuietSeconds: previous.suites.http.waitingForQuietSeconds + timing.suites.http.waitingForQuietSeconds };
}
// Measurement time: the suites that load the backends, without waiting for a quiet machine.
const measurementSeconds = ['http', 'compute'].filter((s) => all[s]).reduce((n, s) => n + all[s].seconds - all[s].waitingForQuietSeconds, 0);
ctx.save('timing', { ...previous, mode, suites: all, measurementSeconds });
const thisRun = (Date.now() - begin) / 1000;
mkdirSync(join(repo, 'results/local'), { recursive: true });
writeFileSync(join(repo, 'results/local/.latest'), `${relative(repo, out)}\n`);
ctx.log(`done in ${thisRun.toFixed(0)} s${timing.suites.http || timing.suites.compute ? ` (${measurementSeconds.toFixed(0)} s of measurements)` : ''}`);

/**
 * Pins the backend, the load generator and the compute benchmark to disjoint vCPUs of
 * the Docker VM, so the load generator never competes with the system under test.
 * vCPUs 0–1 are left to the VM, Docker and this runner: on Docker Desktop they carry
 * the VM's interrupt and housekeeping load, and a backend pinned there measured about
 * half the throughput of the same backend on any other pair (docs/methodology.md).
 * The compute benchmark never runs during HTTP load, so it reuses the k6 vCPUs.
 */
function cpuLayout(ncpu) {
  const warnings = [];
  const range = (a, b) => (a === b ? `${a}` : `${a}-${b}`);
  if (ncpu >= 12) {
    return { ncpu, backend: { 1: '2', 2: '2-3' }, loadgen: '4-11', compute: { cpuset: '4-7', threads: 4 }, warnings };
  }
  if (ncpu >= 8) {
    warnings.push(`${ncpu} CPUs: k6 gets 4 vCPUs and may limit the fastest scenarios (see the load generator check in full mode)`);
    return { ncpu, backend: { 1: '2', 2: '2-3' }, loadgen: '4-7', compute: { cpuset: '4-7', threads: 4 }, warnings };
  }
  if (ncpu >= 5) {
    warnings.push(`only ${ncpu} CPUs: the load generator gets ${ncpu - 3}; results may be limited by it`);
    return { ncpu, backend: { 1: '1', 2: '1-2' }, loadgen: range(3, ncpu - 1), compute: { cpuset: range(3, ncpu - 1), threads: ncpu - 3 }, warnings };
  }
  warnings.push(`only ${ncpu} CPUs: the backend and the load generator share CPUs; results are not comparable with the reference`);
  return { ncpu, backend: { 1: '0', 2: range(0, Math.min(1, ncpu - 1)) }, loadgen: range(0, ncpu - 1), compute: { cpuset: range(0, ncpu - 1), threads: ncpu }, warnings };
}

/**
 * HTTP in `config.http.passes` independent passes (fresh containers each time). The order of
 * the backends changes between passes (lib/passes.mjs), so no backend always runs first or
 * last. Every pass may add the load-generator headroom check (`http.headroom`: some backends and
 * the nginx ceiling again with k6 on more vCPUs) and, when the compute suite was asked for, one
 * in-process run. Each pass is kept (http-pass-<n>.json, headroom-pass-<n>.json,
 * compute-pass-<n>.json); http.json, headroom.json and compute.json merge them. A pass with a
 * pass-<n>.done marker is not measured again, so an interrupted run resumes.
 */
async function runHttpPasses(ctx) {
  const passes = ctx.config.http.passes ?? 1;
  if (passes === 1 && !ctx.config.http.headroom) return runHttp(ctx);
  const order = ctx.config.backends;
  const orders = passOrders(order, passes);
  const head = ctx.config.http.headroom;
  const headCpus = head?.loadgenCpuset.split(/[-,]/).map(Number) ?? [];
  const useHead = head && Math.max(...headCpus) < ctx.layout.ncpu;
  if (head && !useHead) ctx.log(`WARNING: the headroom check needs vCPUs ${head.loadgenCpuset}; skipped on ${ctx.layout.ncpu} vCPUs`);
  const withCompute = suites.includes('compute');
  const read = (name) => JSON.parse(readFileSync(join(ctx.out, `${name}.json`), 'utf8'));
  for (let i = 0; i < passes; i++) {
    const n = i + 1;
    if (existsSync(join(ctx.out, `pass-${n}.done`))) {
      ctx.log(`pass ${n} of ${passes}: already measured`);
      continue;
    }
    const save = (prefix) => (name, data) => ctx.save(`${prefix}-pass-${n}`, data);
    ctx.log(`pass ${n} of ${passes}: ${orders[i].join(', ')}`);
    await runHttp({ ...ctx, config: { ...ctx.config, backends: orders[i] }, save: save('http') });
    if (useHead) {
      ctx.log(`pass ${n}: load-generator headroom check, k6 on vCPUs ${head.loadgenCpuset}`);
      const http = { ...ctx.config.http, sessions: ctx.config.http.sessions.filter((s) => s.cpus === 2) };
      await runHttp({ ...ctx, layout: { ...ctx.layout, loadgen: head.loadgenCpuset }, config: { ...ctx.config, backends: head.backends, http }, save: save('headroom') });
    }
    if (withCompute) await runCompute({ ...ctx, config: { ...ctx.config, backends: orders[i] }, save: save('compute') });
    writeFileSync(join(ctx.out, `pass-${n}.done`), `${new Date().toISOString()}\n`);
  }
  const all = (prefix) => Array.from({ length: passes }, (_, i) => read(`${prefix}-pass-${i + 1}`));
  ctx.save('http', mergePasses(all('http'), order, orders));
  if (useHead) ctx.save('headroom', mergePasses(all('headroom'), head.backends, orders.map(() => head.backends)));
  if (withCompute) ctx.save('compute', mergeCompute(all('compute'), order));
}
