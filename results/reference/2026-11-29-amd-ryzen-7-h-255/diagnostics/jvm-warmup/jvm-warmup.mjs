// JVM warm-up diagnostic, run on the AMD machine after its five main passes. Not part of the main sample.
//
// Question: in the main passes Kotlin and Java gained 7–14% between two warm-up windows, in the same window
// in every pass but in different windows for each platform and CPU limit; on AMD, Kotlin at 1 vCPU gained
// 7–11% only after the 90 s warm-up. What happens in the JVM at that moment?
//
// Each session follows benchmarks/config/full.json except for the warm-up curve: 30 s of mixed load, then
// 21 windows of 10 s of calculations (240 s of load instead of 90 s), then the same measured phases. Every
// session runs twice, in a fresh container each time:
//   logged  - GC, safepoint, thread, JIT compilation and deoptimization logs (JAVA_TOOL_OPTIONS; the images
//             are unchanged), written to a bind-mounted directory;
//   control - the same container without JAVA_TOOL_OPTIONS, to show what the logging costs.
// Kotlin and Java at 2 and 1 vCPUs, three passes; the order of the logged and control runs alternates.
// Besides the k6 phases, the container's CPU time, memory and number of threads (pids) are kept once a
// second from the Docker API.
//
// Runs inside the bench container (as benchmarks/run.mjs), started by run.sh next to this file:
//   node <this file> --out <dir under the repository> [--passes 3] [--windows 21] [--smoke]
// --smoke: one logged Kotlin session at 1 vCPU with two windows, to check the set-up.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { api, docker, dockerOk, removeContainer, statsStream } from '../../../../../benchmarks/lib/docker.mjs';
import { applications } from '../../../../../benchmarks/lib/inputs.mjs';
import { waitForQuiet } from '../../../../../benchmarks/lib/quiet.mjs';
import { cgroupParent, K6_IMAGE, limits, NETWORK, prepareNetwork, prodImage, pull, waitReady } from '../../../../../benchmarks/suites/common.mjs';
import { k6, timedCalculation, verifiedRequests } from '../../../../../benchmarks/suites/http.mjs';

const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const smoke = args.includes('--smoke');
const passes = Number(option('passes', smoke ? 1 : 3));
const windows = Number(option('windows', smoke ? 2 : 21));
const out = resolve(repo, option('out', 'results/local/jvm-warmup'));
const hostRepo = process.env.HOST_REPO;
if (!hostRepo) throw new Error('HOST_REPO (the host path of the repository) is needed for the log directory bind mount');

export const LOG_DIR = '/jvmlogs';
const decorations = 'utctime,uptimemillis,level,tags';
export const JAVA_TOOL_OPTIONS = [
  `-Xlog:gc*=info:file=${LOG_DIR}/gc.log:${decorations}:filecount=0`,
  `-Xlog:safepoint=info,os+thread=info:file=${LOG_DIR}/runtime.log:${decorations}:filecount=0`,
  `-Xlog:jit+compilation=debug,deoptimization=debug:file=${LOG_DIR}/jit.log:${decorations}:filecount=0`,
].join(' ');

// Order of the sessions in each pass: [backend, vCPUs, variant]. As in the main passes, each backend's
// 2-vCPU session comes before its 1-vCPU session; logged and control alternate between passes.
const PLAN = [
  [['kotlin', 2, 'logged'], ['kotlin', 2, 'control'], ['kotlin', 1, 'logged'], ['kotlin', 1, 'control'], ['java', 2, 'logged'], ['java', 2, 'control'], ['java', 1, 'logged'], ['java', 1, 'control']],
  [['java', 2, 'control'], ['java', 2, 'logged'], ['java', 1, 'control'], ['java', 1, 'logged'], ['kotlin', 2, 'control'], ['kotlin', 2, 'logged'], ['kotlin', 1, 'control'], ['kotlin', 1, 'logged']],
  [['kotlin', 2, 'control'], ['kotlin', 2, 'logged'], ['kotlin', 1, 'logged'], ['kotlin', 1, 'control'], ['java', 2, 'logged'], ['java', 2, 'control'], ['java', 1, 'control'], ['java', 1, 'logged']],
];
const plan = smoke ? [[['kotlin', 1, 'logged']]] : PLAN.slice(0, passes);

const full = JSON.parse(readFileSync(join(repo, 'benchmarks/config/full.json'), 'utf8'));
/** The session's phases: the main protocol's, with `windows` calculation windows instead of six. */
function phasesFor(cpus) {
  const main = full.http.sessions.find((s) => s.cpus === cpus).phases;
  const warmup = main.find((p) => p.name === 'warmup');
  const window = main.find((p) => p.name === 'warm_calc_1');
  const measured = main.filter((p) => p.name !== 'warmup' && !p.name.startsWith('warm_calc_'));
  return [warmup, ...Array.from({ length: windows }, (_, i) => ({ ...window, name: `warm_calc_${i + 1}` })), ...measured];
}

const info = await api('/info');
if (info.NCPU < 12) throw new Error(`the main passes used 14 vCPUs; this machine has ${info.NCPU}`);
const ctx = {
  repo,
  config: full,
  layout: { ncpu: info.NCPU, backend: { 1: '2', 2: '2-3' }, loadgen: '4-11' },
  quietMs: 0,
  log: (...m) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...m),
};

mkdirSync(out, { recursive: true });
const meta = {
  purpose: 'JVM warm-up diagnostic; not part of the main sample',
  started: new Date().toISOString(),
  windows,
  passes: plan.length,
  plan,
  javaToolOptions: JAVA_TOOL_OPTIONS,
  layout: ctx.layout,
  memory: full.memory,
  gap: full.http.gap,
  k6: K6_IMAGE,
  phases: { 2: phasesFor(2), 1: phasesFor(1) },
  images: {},
};
for (const backend of ['kotlin', 'java']) meta.images[backend] = (await dockerOk(['image', 'inspect', '--format', '{{.Id}}', prodImage(backend)])).trim();
if (!existsSync(join(out, 'meta.json'))) writeFileSync(join(out, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);

await prepareNetwork();
await pull(K6_IMAGE);
const bodies = applications(full.http.bodies, full.http.seed).map((app) => ({ app, json: JSON.stringify(app) }));
ctx.log(`JVM warm-up diagnostic: ${plan.length} pass(es), ${windows} windows; results: ${relative(repo, out)}`);

for (const [i, sessions] of plan.entries()) {
  const pass = i + 1;
  for (const [backend, cpus, variant] of sessions) {
    const id = `${backend}-${cpus}vcpu-${variant}`;
    const file = join(out, `pass-${pass}`, `${id}.json`);
    if (existsSync(file)) {
      ctx.log(`pass ${pass} ${id}: already measured`);
      continue;
    }
    const result = await runSession({ pass, backend, cpus, variant, id });
    writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  }
}
ctx.log('done');

async function runSession({ pass, backend, cpus, variant, id }) {
  const name = `mlb-${backend}`;
  const dir = join(out, `pass-${pass}`, id);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o777); // the JVM runs as a non-root user inside the container
  const hostDir = join(hostRepo, relative(repo, dir));
  await removeContainer(name);
  const quiet = await waitForQuiet(ctx, `${id} (pass ${pass})`);
  const env = variant === 'logged' ? ['-e', `JAVA_TOOL_OPTIONS=${JAVA_TOOL_OPTIONS}`] : [];
  // Both variants get the same bind mount; only the logged one writes to it.
  const runArgs = ['run', '-d', '--name', name, '--network', NETWORK, ...limits(ctx, ctx.layout.backend[cpus]), '-v', `${hostDir}:${LOG_DIR}`, ...env, prodImage(backend)];
  const startedAt = new Date().toISOString();
  const t0 = performance.now();
  const launched = dockerOk(runArgs);
  const stats = statsStream(name);
  const raw = rawStats(name);
  const base = `http://${name}:8080`;
  try {
    const readyMs = await waitReady(base, { start: t0, intervalMs: 5 });
    const containerId = (await launched).trim();
    const firstCalculateMs = await timedCalculation(base, bodies[0].json);
    const requests = await verifiedRequests(base, bodies);
    const phases = phasesFor(cpus);
    const run = await k6(ctx, { phases, gap: full.http.gap, requests: { ...requests, mixed: [...requests.programs, ...requests.calculate] } }, stats);
    let offset = 0;
    const timed = run.phases.map((p, k) => {
      const from = run.start + offset;
      offset += (phases[k].duration + full.http.gap) * 1000;
      return { ...p, fromMs: from, toMs: from + phases[k].duration * 1000 };
    });
    const logs = await docker(['logs', name]);
    writeFileSync(join(dir, 'container.log'), logs.stdout + logs.stderr);
    const windowsLine = timed.filter((p) => p.name.startsWith('warm_calc_')).map((p) => Math.round(p.rps)).join(' ');
    const measured = timed.filter((p) => !p.name.startsWith('warm')).map((p) => `${p.name} ${Math.round(p.rps)}`).join(', ');
    ctx.log(`pass ${pass} ${id}: start ${readyMs.toFixed(0)} ms; windows ${windowsLine}; ${measured}${timed.some((p) => p.badResponses) ? ' BAD RESPONSES' : ''}`);
    return {
      pass, backend, cpus, variant,
      cpuset: ctx.layout.backend[cpus],
      javaToolOptions: variant === 'logged' ? JAVA_TOOL_OPTIONS : null,
      dockerRun: runArgs.map((a) => (a.startsWith(hostRepo) ? a.replace(hostRepo, '<repository>') : a)),
      containerId,
      quiet, startedAt, readyMs, firstCalculateMs,
      k6StartMs: run.start,
      phases: timed,
      samples: raw.samples,
    };
  } finally {
    stats.stop();
    raw.stop();
    await removeContainer(name);
  }
}

/** Every Docker API stats sample (about one a second): CPU time, memory parts and number of tasks. */
function rawStats(container) {
  const samples = [];
  let req;
  let stopped = false;
  const open = (attempt = 0) => {
    if (stopped) return;
    req = http.get({ socketPath: '/var/run/docker.sock', path: `/containers/${container}/stats?stream=true` }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        if (attempt < 50) setTimeout(() => open(attempt + 1), 100);
        return;
      }
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (!line.trim()) continue;
          const s = JSON.parse(line);
          const t = Date.parse(s.read);
          const m = s.memory_stats ?? {};
          if (!Number.isFinite(t) || !m.usage) continue;
          samples.push({ t, cpuNs: s.cpu_stats.cpu_usage.total_usage, usage: m.usage, inactiveFile: m.stats?.inactive_file ?? null, anon: m.stats?.anon ?? null, file: m.stats?.file ?? null, pids: s.pids_stats?.current ?? null });
        }
      });
    });
    req.on('error', () => {});
  };
  open();
  return { samples, stop() { stopped = true; req?.destroy(); } };
}
