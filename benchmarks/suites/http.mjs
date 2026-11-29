// HTTP benchmark of the production images, one session per backend and CPU limit:
//   1. `docker run` → first successful answer (cold start), first calculation;
//   2. every request variant checked against the independent oracle;
//   3. idle memory;
//   4. one k6 run: warm-up and the measured phases one after another, every response
//      compared byte for byte with the verified answer; backend CPU and memory per phase.
// Each backend runs alone, pinned to the same vCPUs with the same memory limit; k6 runs
// on other vCPUs. In full mode a static nginx target shows the load generator's ceiling.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expectedOffers } from '../../tools/oracle.mjs';
import { api, docker, dockerOk, removeContainer, statsStream } from '../lib/docker.mjs';
import { applications, defaultPrograms } from '../lib/inputs.mjs';
import { waitForQuiet } from '../lib/quiet.mjs';
import { buildImage, cgroupParent, K6_IMAGE, limits, NETWORK, NGINX_IMAGE, prepareNetwork, pull, waitReady } from './common.mjs';

export async function runHttp(ctx) {
  const cfg = ctx.config.http;
  await prepareNetwork();
  await pull(K6_IMAGE);
  if (cfg.baseline) await pull(NGINX_IMAGE);
  const bodies = applications(cfg.bodies, cfg.seed).map((app) => ({ app, json: JSON.stringify(app) }));
  const result = { config: cfg, layout: ctx.layout, memory: ctx.config.memory, k6: K6_IMAGE, backends: {}, baseline: null };
  let captured;

  for (const backend of ctx.config.backends) {
    const image = await buildImage(ctx, backend, 'prod');
    const entry = (result.backends[backend] = { sessions: [], coldStarts: [] });
    for (const session of cfg.sessions) {
      const s = await runSession(ctx, { backend, image, session, bodies });
      captured ??= s.requests;
      delete s.requests;
      entry.sessions.push(s);
      entry.coldStarts.push({ cpus: s.cpus, readyMs: s.readyMs, firstCalculateMs: s.firstCalculateMs });
    }
    for (let i = entry.coldStarts.length; i < cfg.coldStarts; i++) entry.coldStarts.push({ cpus: 2, ...(await coldStart(ctx, backend, image, bodies[0].json)) });
    ctx.save('http', result);
  }

  if (cfg.baseline) {
    result.baseline = await runBaseline(ctx, captured);
    ctx.save('http', result);
  }
  return result;
}

async function runSession(ctx, { backend, image, session, bodies }) {
  const name = `mlb-${backend}`;
  const cpus = session.cpus;
  await removeContainer(name);
  const quiet = await waitForQuiet(ctx, `${backend} (${cpus} vCPU)`);
  const started = Date.now();
  const t0 = performance.now();
  const launched = dockerOk(['run', '-d', '--name', name, '--network', NETWORK, ...limits(ctx, ctx.layout.backend[cpus]), image]);
  const stats = statsStream(name);
  const base = `http://${name}:8080`;
  try {
    const readyMs = await waitReady(base, { start: t0, intervalMs: 5 });
    await launched;
    const firstCalculateMs = await timedCalculation(base, bodies[0].json);
    const requests = await verifiedRequests(base, bodies);
    const snapshot = await api(`/containers/${name}/stats?stream=false&one-shot=true`); // idle memory, no waiting
    const stat = snapshot.memory_stats.stats ?? {};
    // The metric (memory.current minus inactive_file), plus its parts from memory.stat: anonymous memory,
    // `file` (page cache including shared memory), shared memory alone, and the active and inactive
    // file cache (file pages are charged to the first container that reads them into the cache).
    const pick = (k) => stat[k] ?? null;
    const idle = { memoryBytes: snapshot.memory_stats.usage - (stat.inactive_file ?? 0), anonBytes: pick('anon'), fileBytes: pick('file'), stat: { anon: pick('anon'), file: pick('file'), shmem: pick('shmem'), active_file: pick('active_file'), inactive_file: pick('inactive_file'), slab: pick('slab'), kernel_stack: pick('kernel_stack'), sock: pick('sock') } };
    const run = await k6(ctx, { phases: session.phases, gap: ctx.config.http.gap, requests: { ...requests, mixed: [...requests.programs, ...requests.calculate] } }, stats);
    const phases = run.phases.filter((p) => p.name !== 'warmup');
    const sessionMs = Date.now() - started;
    ctx.log(`${backend} ${cpus} vCPU: start ${readyMs.toFixed(0)} ms, idle ${(idle.memoryBytes / 2 ** 20).toFixed(1)} MiB; ` +
      phases.map((p) => `${p.name} ${Math.round(p.rps)} req/s p99 ${p.latencyMs.p99?.toFixed(1)} ms${p.badResponses ? ` BAD ${p.badResponses}` : ''}`).join('; '));
    return { cpus, cpuset: ctx.layout.backend[cpus], quiet, readyMs, firstCalculateMs, idleMemoryBytes: idle.memoryBytes, idleAnonBytes: idle.anonBytes, idleFileBytes: idle.fileBytes, idleMemoryStat: idle.stat, phases, sessionMs, requests };
  } finally {
    stats.stop();
    await removeContainer(name);
  }
}

export async function timedCalculation(base, body) {
  const s = performance.now();
  const res = await fetch(`${base}/api/calculate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  await res.text();
  if (res.status !== 200) throw new Error(`${base}: first calculation answered ${res.status}`);
  return performance.now() - s;
}

/** An extra cold start without load (full mode): `docker run` → first answer → first calculation. */
async function coldStart(ctx, backend, image, body) {
  const name = `mlb-start-${backend}`;
  await removeContainer(name);
  const t0 = performance.now();
  const launched = dockerOk(['run', '-d', '--name', name, '--network', NETWORK, ...limits(ctx, ctx.layout.backend[2]), image]);
  try {
    const readyMs = await waitReady(`http://${name}:8080`, { start: t0, intervalMs: 5 });
    await launched;
    return { readyMs, firstCalculateMs: await timedCalculation(`http://${name}:8080`, body) };
  } finally {
    await removeContainer(name);
  }
}

/**
 * Sends every request variant once, checks the answer (programs against the known
 * initial terms, offers against the oracle) and keeps the exact bytes for k6.
 */
export async function verifiedRequests(base, bodies) {
  const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
  const programsRes = await fetch(`${base}/api/programs`);
  const programsText = await programsRes.text();
  if (programsRes.status !== 200 || canon(JSON.parse(programsText)) !== canon({ programs: defaultPrograms })) {
    throw new Error(`${base}: unexpected GET /api/programs answer: ${programsText.slice(0, 300)}`);
  }
  const calculate = [];
  for (const { app, json } of bodies) {
    const res = await fetch(`${base}/api/calculate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json });
    const text = await res.text();
    const offers = res.status === 200 ? JSON.parse(text).offers : undefined;
    const expected = expectedOffers(app, defaultPrograms);
    const actual = offers?.map((o) => ({ programId: o.programId, available: o.available, loanAmount: o.loanAmount, reasons: o.reasons.map((r) => r.code), payment: o.payment }));
    if (!actual || canon(actual) !== canon(expected)) throw new Error(`${base}: POST /api/calculate ${json} does not match the oracle: ${text.slice(0, 500)}`);
    calculate.push({ method: 'POST', url: `${base}/api/calculate`, body: json, expected: text });
  }
  return { programs: [{ method: 'GET', url: `${base}/api/programs`, body: null, expected: programsText }], calculate };
}

/** Runs k6 in its own container on the load-generator vCPUs; returns per-phase metrics. */
export async function k6(ctx, k6Config, backendStats) {
  const template = readFileSync(join(ctx.repo, 'benchmarks/k6/load.js'), 'utf8');
  const script = template.replace('const CFG = __CONFIG__;', `const CFG = ${JSON.stringify(k6Config)};`);
  if (script === template) throw new Error('benchmarks/k6/load.js: the CFG placeholder is missing');
  const name = `mlb-k6-${process.pid}-${Date.now()}`;
  const k6Stats = statsStream(name);
  const run = await docker(['run', '--rm', '-i', '--name', name, '--network', NETWORK, '--cpuset-cpus', ctx.layout.loadgen, ...cgroupParent(), K6_IMAGE, 'run', '--quiet', '--no-color', '-'], { input: script });
  k6Stats.stop();
  const line = run.stdout.split('\n').find((l) => l.startsWith('K6_SUMMARY '));
  const start = Number(/K6_START (\d+)/.exec(run.stderr + run.stdout)?.[1]);
  if (!line || !start) throw new Error(`k6 failed (${run.code}): ${run.stderr.slice(-2000)}`);
  const { metrics } = JSON.parse(line.slice('K6_SUMMARY '.length));
  const lastEnd = start + k6Config.phases.reduce((n, p) => n + (p.duration + k6Config.gap) * 1000, 0);
  await backendStats?.sampleAfter(lastEnd, 2500); // the backend is still running: wait for a sample after the last phase
  let offset = 0;
  const phases = k6Config.phases.map((p) => {
    const sub = (m) => metrics[`${m}{scenario:${p.name}}`]?.values;
    const d = sub('http_req_duration') ?? {};
    const from = start + offset;
    const to = from + p.duration * 1000;
    offset += (p.duration + k6Config.gap) * 1000;
    const requests = sub('http_reqs')?.count ?? 0;
    return {
      name: p.name,
      endpoint: p.set,
      model: p.model,
      concurrency: p.vus ?? null,
      rate: p.rate ?? null,
      durationSeconds: p.duration,
      requests,
      rps: requests / p.duration,
      latencyMs: { avg: d.avg, min: d.min, p50: d.med, p90: d['p(90)'], p95: d['p(95)'], p99: d['p(99)'], max: d.max },
      badResponses: sub('bad_responses')?.passes ?? 0,
      failedRate: sub('http_req_failed')?.rate ?? 0,
      droppedIterations: sub('dropped_iterations')?.count ?? 0,
      backendCpuCores: backendStats?.cpuBetween(from, to) ?? null,
      backendMemoryMaxBytes: backendStats?.maxMemoryBetween(from, to) ?? null,
      loadgenCpuCores: k6Stats.cpuBetween(from, to),
    };
  });
  return { phases, start };
}

/**
 * The load generator's ceiling: nginx answering with the same bytes, pinned to the
 * backend's vCPUs, driven by the same phases.
 */
async function runBaseline(ctx, captured) {
  const name = 'mlb-baseline';
  const programs = captured.programs[0].expected;
  const calculate = captured.calculate[0].expected;
  // No access log and unlimited keep-alive: nginx's defaults would make the baseline measure nginx.
  const conf = `server {
  listen 8080;
  access_log off;
  keepalive_requests 1000000;
  default_type application/json;
  location = /api/programs { return 200 '${programs}'; }
  location = /api/calculate { return 200 '${calculate}'; }
}
`;
  if (conf.split("'").length !== 5) throw new Error('baseline bodies contain quotes');
  await removeContainer(name);
  const quiet = await waitForQuiet(ctx, 'baseline');
  await dockerOk(['create', '--name', name, '--network', NETWORK, ...limits(ctx, ctx.layout.backend[2]), NGINX_IMAGE]);
  await dockerOk(['cp', '-', `${name}:/etc/nginx/conf.d/`], { input: tarOf('default.conf', conf) });
  await dockerOk(['start', name]);
  const base = `http://${name}:8080`;
  try {
    await waitReady(base);
    const requests = {
      programs: [{ method: 'GET', url: `${base}/api/programs`, body: null, expected: programs }],
      calculate: captured.calculate.map((r) => ({ ...r, url: `${base}/api/calculate`, expected: calculate })),
    };
    requests.mixed = [...requests.programs, ...requests.calculate];
    const phases = ctx.config.http.sessions[0].phases.filter((p) => p.name === 'warmup' || (p.model === 'closed' && p.vus >= 32));
    const run = await k6(ctx, { phases, gap: ctx.config.http.gap, requests });
    const measured = run.phases.filter((p) => p.name !== 'warmup');
    ctx.log(`baseline (nginx): ${measured.map((p) => `${p.name} ${Math.round(p.rps)} req/s, k6 ${p.loadgenCpuCores?.toFixed(2)} cores`).join('; ')}`);
    return { cpus: 2, image: NGINX_IMAGE, quiet, phases: measured };
  } finally {
    await removeContainer(name);
  }
}

/** A one-file tar archive, for `docker cp -`. */
function tarOf(fileName, text) {
  const data = Buffer.from(text);
  const header = Buffer.alloc(512);
  const put = (s, off, len) => header.write(s.padEnd(len, '\0').slice(0, len), off, 'utf8');
  put(fileName, 0, 100);
  put('0000644', 100, 8);
  put('0000000', 108, 8);
  put('0000000', 116, 8);
  put(data.length.toString(8).padStart(11, '0'), 124, 12);
  put(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0'), 136, 12);
  header.fill(' ', 148, 156);
  header.write('0', 156);
  put('ustar', 257, 6);
  put('00', 263, 2);
  const sum = header.reduce((a, b) => a + b, 0);
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  const pad = Buffer.alloc((512 - (data.length % 512)) % 512);
  return Buffer.concat([header, data, pad, Buffer.alloc(1024)]);
}
