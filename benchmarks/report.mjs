// Turns a results directory into tables and charts. Every number in docs/results.md and
// in the README's results block comes from here, never typed by hand.
//
//   node benchmarks/report.mjs <results dir | latest | reference> [--publish]
//
// Writes <dir>/summary.md, <dir>/csv/*.csv and <dir>/charts/*.svg. With --publish
// (reference results only) also writes docs/results.md, docs/images/*.svg and the block
// between the results markers in README.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { groupedBars, SERIES } from './lib/charts.mjs';
import { median } from './lib/stats.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const BACKENDS = SERIES.map((s) => s.key);
const LABEL = Object.fromEntries(SERIES.map((s) => [s.key, s.label]));

// The published runs, both with the same protocol (benchmarks/config/full.json). The main reference fills
// docs/results.md, the README table and the 28 head-to-head pages; the second machine has its own results
// page, a short table on every head-to-head page, and the comparison of the two machines
// (benchmarks/platforms.mjs, docs/platforms.md).
export const REFERENCES = [
  { dir: '2026-11-29-apple-m4-max', main: true, page: 'results.md', images: 'images', label: 'Apple M4 Max' },
  {
    dir: '2026-11-29-amd-ryzen-7-h-255', page: 'results-amd.md', images: 'images/amd', label: 'AMD Ryzen 7 H 255', setting: 'Ubuntu 24.04 in a KVM virtual machine, Docker Engine',
    // Caveats shown under the second machine's table on the pages of these stacks (keys: backends).
    notes: Object.fromEntries(['java', 'kotlin'].map((b) => [b, 'On this machine the JVM\'s `GET` and calculation at 1 vCPU were measured before or while its garbage collector enlarged the young generation, which coincided with a 6–10% rise in a diagnostic on the same machine: Java\'s calculation at 1 vCPU was about 7% below, Kotlin\'s 1–2% below, and both `GET` values 7–9% below the values measured after the enlargement ([diagnostic](../../results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/README.md)). Compare Java and Kotlin at 1 vCPU on this machine with that in mind.'])),
  },
];
const referenceDir = (ref) => join(repo, 'results/reference', ref.dir);

export function resolveResults(name) {
  if (name === 'latest') {
    const latest = join(repo, 'results/local/.latest');
    if (!existsSync(latest)) throw new Error('no local results yet: run make benchmark');
    return resolve(repo, readFileSync(latest, 'utf8').trim());
  }
  if (name === 'reference') return referenceDir(REFERENCES.find((x) => x.main));
  return resolve(repo, name);
}

export function load(dir) {
  const read = (f) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), 'utf8')) : null);
  const fdir = join(dir, 'functional');
  const functional = existsSync(join(fdir, 'parity-1.json'))
    ? {
        parity: readdirSync(fdir).filter((f) => /^parity-.*\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(fdir, f), 'utf8'))),
        e2e: read('functional/e2e.json'),
        contracts: read('functional/contracts.json'),
        unit: unitTests(fdir),
      }
    : null;
  const hostFile = join(dir, 'host-activity.tsv');
  const host = existsSync(hostFile)
    ? readFileSync(hostFile, 'utf8').trim().split('\n').slice(1).map((l) => { const [t, docker, other, steal] = l.split('\t'); return { t, docker: Number(docker), other: Number(other), steal: steal == null ? null : Number(steal) }; })
    : null;
  return { env: read('environment.json'), timing: read('timing.json'), http: read('http.json'), headroom: read('headroom.json'), compute: read('compute.json'), footprint: read('footprint.json'), code: read('code.json'), build: read('build.json'), functional, host, provenance: read('provenance.json') };
}

// Test counts from the logs of `make research` (each tool prints its own summary).
function unitTests(fdir) {
  const log = (b) => (existsSync(join(fdir, `unit-${b}.log`)) ? readFileSync(join(fdir, `unit-${b}.log`), 'utf8').replace(/\x1b\[[0-9;]*m/g, '') : null);
  const out = {};
  const go = log('go');
  if (go) out.go = { passed: (go.match(/^\s*--- PASS:/gm) ?? []).length, failed: (go.match(/^\s*--- FAIL:/gm) ?? []).length };
  const nm = log('nest')?.match(/Tests\s+(?:(\d+) failed \| )?(\d+) passed/);
  if (nm) out.nest = { passed: Number(nm[2]), failed: Number(nm[1] ?? 0) };
  const dm = log('dotnet')?.match(/Failed:\s+(\d+), Passed:\s+(\d+)/);
  if (dm) out.dotnet = { passed: Number(dm[2]), failed: Number(dm[1]) };
  const rust = [...(log('rust') ?? '').matchAll(/test result: \w+\. (\d+) passed; (\d+) failed/g)];
  if (rust.length) out.rust = { passed: rust.reduce((n, m) => n + Number(m[1]), 0), failed: rust.reduce((n, m) => n + Number(m[2]), 0) };
  // JUnit XML summaries (Gradle): Kotlin and Java.
  for (const b of ['kotlin', 'java']) {
    const suites = [...(log(b) ?? '').matchAll(/tests="(\d+)" skipped="(\d+)" failures="(\d+)" errors="(\d+)"/g)];
    if (suites.length) {
      out[b] = {
        passed: suites.reduce((n, m) => n + Number(m[1]) - Number(m[2]) - Number(m[3]) - Number(m[4]), 0),
        failed: suites.reduce((n, m) => n + Number(m[3]) + Number(m[4]), 0),
      };
    }
  }
  // PHPUnit: "OK (70 tests, 210 assertions)" or "Tests: 70, Assertions: 210, Errors: 1, Failures: 2, Skipped: 1."
  const php = log('php');
  const phpOk = php?.match(/^OK \((\d+) tests?, /m);
  const phpSummary = [...(php ?? '').matchAll(/^Tests: (\d+), Assertions: \d+(.*)$/gm)].at(-1);
  if (phpOk) out.php = { passed: Number(phpOk[1]), failed: 0 };
  else if (phpSummary) {
    const count = (name) => Number(phpSummary[2].match(new RegExp(`${name}: (\\d+)`))?.[1] ?? 0);
    const failed = count('Errors') + count('Failures');
    out.php = { passed: Number(phpSummary[1]) - failed - count('Skipped') - count('Incomplete'), failed };
  }
  // pytest: the last summary line, e.g. "== 2 failed, 68 passed, 1 warning in 0.52s ==".
  const pyLine = (log('python') ?? '').split('\n').filter((l) => /\d+ (passed|failed)/.test(l) && / in [\d.]+s/.test(l)).at(-1);
  if (pyLine) {
    const count = (name) => Number(pyLine.match(new RegExp(`(\\d+) ${name}`))?.[1] ?? 0);
    out.python = { passed: count('passed'), failed: count('failed') + count('error') + count('errors') };
  }
  return out;
}

// --- aggregation -----------------------------------------------------------------

// Phases before the measured ones: the warm-up windows (and the warm-up check of older runs).
const isMeasured = (name) => !name.startsWith('warm') && !name.endsWith('_warmcheck');
const LIMIT = 0.9; // a backend at this share of the load generator's ceiling is a lower bound
const spreadOf = (xs) => (Math.max(...xs) - Math.min(...xs)) / median(xs);

/** Memory and start-up of one session; with passes, the median and every pass's value. */
function sessionSummary(s, starts) {
  const n = s.passes?.readyMs?.length ?? 1;
  const measured = s.phases.filter((p) => isMeasured(p.name));
  const loadPerPass = Array.from({ length: n }, (_, i) => Math.max(...measured.map((p) => (p.passes ? p.passes.backendMemoryMaxBytes[i] : p.backendMemoryMaxBytes) ?? 0)));
  const coldStarts = starts.length ? starts.map((c) => c.readyMs) : (s.passes?.readyMs ?? [s.readyMs]);
  return {
    idleMemory: s.idleMemoryBytes,
    idleMemoryPasses: s.passes?.idleMemoryBytes ?? [s.idleMemoryBytes],
    loadMemory: median(loadPerPass),
    loadMemoryPasses: loadPerPass,
    coldStart: median(coldStarts),
    coldStarts,
    firstCalculation: starts.length ? median(starts.map((c) => c.firstCalculateMs)) : s.firstCalculateMs,
  };
}

/** Per backend: phases by key "cpus|phase", memory and cold start per CPU limit; compute medians. */
export function aggregate(r) {
  const a = { http: {}, compute: {}, headroom: {} };
  for (const [b, entry] of Object.entries(r.http?.backends ?? {})) {
    const phases = {};
    for (const s of entry.sessions) for (const p of s.phases) phases[`${s.cpus}|${p.name}`] = p;
    const byCpus = {};
    // Older runs recorded cold starts without the CPU limit: then each session's own start is used.
    const tagged = entry.coldStarts.some((c) => c.cpus != null);
    for (const s of entry.sessions) byCpus[s.cpus] = sessionSummary(s, tagged ? entry.coldStarts.filter((c) => c.cpus === s.cpus) : entry.sessions.length === 1 ? entry.coldStarts : []);
    const main = byCpus[2] ?? Object.values(byCpus)[0];
    // Memory is compared at 1 vCPU when there is such a session: it runs right after the same image's
    // 2-vCPU session, so the image's files are already in the page cache and are not charged to it
    // (docs/methodology.md#memory). Without a 1-vCPU session, the main session's values are used.
    const mem = byCpus[1] ?? main;
    a.http[b] = { phases, byCpus, ...main, memoryCpus: byCpus[1] ? 1 : main === byCpus[2] ? 2 : null, idleMemory: mem.idleMemory, idleMemoryPasses: mem.idleMemoryPasses, loadMemory: mem.loadMemory, loadMemoryPasses: mem.loadMemoryPasses };
  }
  a.baseline = Object.fromEntries((r.http?.baseline?.phases ?? []).filter((p) => isMeasured(p.name)).map((p) => [p.name, p]));
  for (const [b, entry] of Object.entries(r.headroom?.backends ?? {})) a.headroom[b] = Object.fromEntries(entry.sessions[0].phases.map((p) => [p.name, p]));
  a.headroomBaseline = Object.fromEntries((r.headroom?.baseline?.phases ?? []).map((p) => [p.name, p]));
  /** A backend's throughput as a share of the nginx ceiling in the same pass (2 vCPUs), the median of the passes. */
  a.share = (b, name) => {
    const p = a.http[b]?.phases[`2|${name}`];
    const n = a.baseline[name];
    if (!p || !n) return null;
    return p.passes && n.passes ? median(p.passes.rps.map((x, i) => x / n.passes.rps[i])) : p.rps / n.rps;
  };
  // The protocol's two criteria: at least 90% of the nginx ceiling of the same pass, or k6 busy on at
  // least 90% of its vCPUs during the phase (median of the passes).
  const k6Cpus = (r.http?.layout?.loadgen ?? '').split(',').reduce((n, part) => { const [x, y = x] = part.split('-').map(Number); return n + (Number.isFinite(x) ? y - x + 1 : 0); }, 0);
  a.limited = (b, key) => key.startsWith('2|') && ((a.share(b, key.slice(2)) ?? 0) >= LIMIT || (k6Cpus > 0 && (a.http[b]?.phases[key]?.loadgenCpuCores ?? 0) >= LIMIT * k6Cpus));
  /** Per pass ratio of two phases of one backend: [median, min, max]. */
  a.ratio = (b, k1, k2, f = (x, y) => x / y) => {
    const p1 = a.http[b]?.phases[k1];
    const p2 = a.http[b]?.phases[k2];
    if (!p1 || !p2) return null;
    const xs = p1.passes && p2.passes ? p1.passes.rps.map((x, i) => f(x, p2.passes.rps[i])) : [f(p1.rps, p2.rps)];
    return [median(xs), Math.min(...xs), Math.max(...xs)];
  };
  for (const [b, runs] of Object.entries(r.compute?.backends ?? {})) {
    const workloads = {};
    for (const name of runs[0].workloads.map((w) => w.name)) {
      const perRun = runs.map((run) => run.workloads.find((w) => w.name === name));
      const samples = perRun.flatMap((w) => w.nsPerOp);
      const runMedians = perRun.map((w) => median(w.nsPerOp));
      workloads[name] = { ns: median(runMedians), min: Math.min(...samples), max: Math.max(...samples), runMin: Math.min(...runMedians), runMax: Math.max(...runMedians), alloc: median(perRun.map((w) => w.allocBytesPerOp)), threads: perRun[0].threads };
    }
    a.compute[b] = { runtime: runs[0].runtime, library: runs[0].library, gc: runs[0].gc ?? null, runs: runs.length, workloads, speedup: workloads.offers_batch.ns / workloads.offers_parallel.ns };
  }
  return a;
}

// --- formatting --------------------------------------------------------------------

const ok = (v) => v != null && Number.isFinite(v);
const fmt = {
  int: (v) => (ok(v) ? Math.round(v).toLocaleString('en-US') : '–'),
  rps: (v) => (!ok(v) ? '–' : v >= 10_000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v).toLocaleString('en-US')),
  ms: (v) => (!ok(v) ? '–' : v >= 100 ? Math.round(v).toLocaleString('en-US') : v >= 10 ? v.toFixed(1) : v.toFixed(2)),
  mib: (v) => (!ok(v) ? '–' : (v / 2 ** 20).toFixed(v >= 100 * 2 ** 20 ? 0 : 1)),
  mb: (v) => (!ok(v) ? '–' : (v / 1e6).toFixed(v >= 100e6 ? 0 : 1)),
  us: (ns) => (!ok(ns) ? '–' : ns >= 10_000 ? (ns / 1000).toFixed(1) : (ns / 1000).toFixed(2)),
  s: (ms) => (!ok(ms) ? '–' : (ms / 1000).toFixed(ms >= 10_000 ? 0 : ms >= 1000 ? 1 : 2)),
  cores: (v) => (ok(v) ? v.toFixed(2) : '–'),
};
const table = (header, rows) => [`| ${header.join(' | ')} |`, `| ${header.map((_, i) => (i === 0 ? '---' : '---:')).join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const present = (obj) => BACKENDS.filter((b) => obj?.[b]);
const csv = (rows) => rows.map((r) => r.map((v) => (typeof v === 'string' && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : (v ?? ''))).join(',')).join('\n') + '\n';
const chartRef = (name, prefix, alt) => `<picture><source media="(prefers-color-scheme: dark)" srcset="${prefix}${name}-dark.svg"><img src="${prefix}${name}.svg" alt="${alt}" width="900"></picture>`;

const dagger = (a, b, key) => (a.limited(b, key) ? ' †' : '');
const pctFmt = (v) => (ok(v) ? `${Math.round(v * 100)}%` : '–');
const signed = (v) => (ok(v) ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%` : '–');
const cpuPer = (p) => (p?.backendCpuCores ? (p.backendCpuCores * 1e6) / p.rps : null);
const passRange = (xs, f) => (xs?.length > 1 ? `${f(Math.min(...xs))}–${f(Math.max(...xs))}` : '–');
const words = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const vcpus = (c) => (Number(c) === 1 ? '1 vCPU' : `${c} vCPUs`);

const PHASE = {
  programs_c32: ['GET /api/programs', '32 connections'],
  calculate_c1: ['POST /api/calculate', '1 connection'],
  calculate_c32: ['POST /api/calculate', '32 connections'],
  calculate_c256: ['POST /api/calculate', '256 connections'],
};
const phaseLabel = (key) => {
  const [cpus, name] = key.split('|');
  if (name.startsWith('calculate_rate')) return ['POST /api/calculate', `fixed ${fmt.int(Number(name.slice(14)))} req/s, ${vcpus(cpus)}`];
  const [label, sub] = PHASE[name] ?? [name, ''];
  return [label, cpus === '1' ? `${sub}, 1 vCPU` : `${sub}, 2 vCPUs`];
};
const WORKLOAD = {
  annuity_single: ['One annuity payment', '$400,000 · 6.5% · 30 years'],
  annuity_batch: ['Annuity batch', 'per payment, varied inputs'],
  offers_batch: ['Offers, 1 thread', 'per application, 3 programs'],
  offers_parallel: ['Offers, all threads', 'per application, 4 threads'],
};

export function render(r, a, { imagePrefix = 'charts/', docsPrefix = '../../../docs/' } = {}) {
  const md = [];
  const charts = {};
  const bs = present(a.http).length ? present(a.http) : BACKENDS;
  const env = r.env;
  const t = r.timing;

  md.push('## Environment', '');
  if (env) {
    const h = env.host;
    const quiet = [...Object.values(r.http?.backends ?? {}).flatMap((e) => e.sessions.map((s) => s.quiet)), ...Object.values(r.compute?.backends ?? {}).flat().map((x) => ({ foreignCpuCores: x.foreignCpuCores }))].filter((q) => q && ok(q.foreignCpuCores));
    const when = (d) => d.slice(0, 16).replace('T', ' ');
    let hostText = null;
    if (r.host?.length) {
      let run = 0;
      let longest = 0;
      for (const x of r.host) {
        run = x.other > 100 ? run + 1 : 0;
        longest = Math.max(longest, run);
      }
      const steal = r.host.filter((x) => ok(x.steal));
      hostText = `${steal.length ? 'tasks outside the benchmark containers and the Docker daemons' : 'processes outside Docker'}, sampled every 30 s (100% = one core): median ${Math.round(median(r.host.map((x) => x.other)))}%, highest ${Math.max(...r.host.map((x) => x.other))}%, ${longest ? `above 100% in at most ${longest} consecutive samples` : 'never above 100%'}${steal.length ? `; CPU steal (vCPU time taken by the hypervisor): median ${median(steal.map((x) => x.steal)).toFixed(1)}%, highest ${Math.max(...steal.map((x) => x.steal)).toFixed(1)}%` : ''} (\`host-activity.tsv\`)`;
    }
    const hours = (sec) => (sec >= 3600 ? ` (${(sec / 3600).toFixed(1)} h)` : '');
    md.push(table(['', ''], [
      // The end: recorded in environment.json, or else the last sample of the host monitor.
      ['Date (UTC)', env.end ? `${when(env.date)} – ${when(env.end)}` : r.host?.length ? `${when(env.date)} – ${r.host.at(-1).t.slice(0, 16)} (last sample of the host monitor)` : when(env.date)],
      ['Mode', `${env.mode} (\`benchmarks/config/${env.mode}.json\`)`],
      ['Host', h ? `${h.cpu}, ${h.logicalCpus} logical CPUs, ${(h.memoryBytes / 2 ** 30).toFixed(0)} GiB, ${h.osVersion} (${h.arch})${r.provenance?.machine ? `; ${r.provenance.machine}` : ''}` : 'not recorded'],
      ['Docker', env.docker.operatingSystem === 'Docker Desktop'
        ? `${env.docker.operatingSystem} (Docker Engine ${env.docker.engine}), VM with ${env.docker.cpus} vCPUs and ${(env.docker.memoryBytes / 2 ** 30).toFixed(1)} GiB, ${env.docker.architecture}`
        : `Docker Engine ${env.docker.engine} on ${env.docker.operatingSystem} (kernel ${env.docker.kernel}, cgroup v${env.docker.cgroup}), ${env.docker.cpus} CPUs and ${(env.docker.memoryBytes / 2 ** 30).toFixed(1)} GiB, ${env.docker.architecture}`],
      ['Pinning', `backend vCPUs ${env.layout.backend[2]}${Object.values(r.http?.backends ?? {}).some((e) => e.sessions.some((s) => s.cpus === 1)) ? ` (1-vCPU sessions: ${env.layout.backend[1]})` : ''}, k6 ${env.layout.loadgen}${r.headroom ? ` (headroom check: ${r.headroom.layout.loadgen})` : ''}, in-process benchmark ${env.layout.compute.cpuset}; ${env.memoryLimit} memory per backend, no swap`],
      ['Other containers before each block', quiet.length ? `at most ${Math.max(...quiet.map((q) => q.foreignCpuCores)).toFixed(2)} CPU cores${quiet.some((q) => q.busy) ? ' (some blocks measured on a busy machine)' : ''}` : 'not recorded'],
      ...(hostText ? [['Host activity', hostText]] : []),
      ...(t ? [['Time', [ok(t.imagesSeconds) && `images ${t.imagesSeconds} s`, ok(t.functionalSeconds) && `functional checks ${t.functionalSeconds} s`, ok(t.measurementSeconds) && `**measurements ${fmt.int(t.measurementSeconds)} s${hours(t.measurementSeconds)}**`, ok(t.wallSeconds) && `wall time ${fmt.int(t.wallSeconds)} s${hours(t.wallSeconds)}`, t.suites?.build && `build timings ${Math.round(t.suites.build.seconds)} s`].filter(Boolean).join(', ')]] : []),
    ]), '');
  }

  if (r.functional) {
    const f = r.functional;
    md.push('## Functional equivalence', '');
    md.push(table(['Backend', 'Unit and API tests', 'Differential test vs Go', 'Browser E2E', 'TS types vs Go'], BACKENDS.map((b) => {
      const u = f.unit?.[b];
      const same = f.parity.reduce((n, p) => n + (p.backends[b]?.identical ?? 0), 0);
      const diff = f.parity.reduce((n, p) => n + (p.backends[b]?.different ?? 0), 0);
      const e2e = f.e2e?.[b];
      const ct = f.contracts?.types?.[b];
      return [LABEL[b], u ? `${u.passed} passed, ${u.failed} failed` : '–', b === 'go' ? 'reference' : `${fmt.int(same)} identical, ${diff} different`, e2e ? `${e2e.filter((s) => s.passed).length}/${e2e.length}` : '–', b === 'go' ? 'reference' : ct ? `${ct.identical}/${ct.total}` : '–'];
    })), '');
    const sum = (k) => f.parity.reduce((n, p) => n + p.oracle[k], 0);
    md.push(`Differential test: ${f.parity.map((p) => `${fmt.int(p.requests)} requests (seed ${p.seed})`).join(', ')}. Independent oracle (exact BigInt arithmetic, the documented rounding policy): **${fmt.int(sum('offersChecked'))} offers checked, ${sum('mismatches')} mismatches**; exact arithmetic without intermediate rounding would change the cent in ${sum('exactArithmeticDiffers')} of them.`);
    if (f.contracts) md.push('', `Zod schemas generated from each spec: ${Object.entries(f.contracts.zod).map(([k, v]) => `${k} ${v.payloads} payloads, ${v.mismatches.length ? 'DIFFERENT' : 'same verdicts'}`).join('; ')}.`);
    md.push('');
  }

  if (present(a.http).length) {
    const keys = [...new Set(bs.flatMap((b) => Object.keys(a.http[b].phases)))];
    const closed = keys.filter((k) => !k.includes('_rate') && isMeasured(k.split('|')[1]));
    const opens = keys.filter((k) => k.includes('_rate')).sort((x, y) => y.localeCompare(x));
    const cpusList = [...new Set(keys.map((k) => Number(k.split('|')[0])))].sort((x, y) => y - x);
    const anyLimited = bs.some((b) => closed.some((k) => a.limited(b, k)));
    const limitNote = anyLimited ? `† At least ${LIMIT * 100}% of the load generator's ceiling in the same pass, or k6 busy on at least ${LIMIT * 100}% of its vCPUs (see the load generator check): the value is a lower bound of what the backend could serve.` : null;
    md.push('## HTTP', '');
    md.push('Closed model (k6, N connections, each sending the next request when the answer arrives): requests per second over the phase and its latency percentiles. Every response was compared byte for byte with an answer verified against the oracle ("bad" counts mismatches).', '');
    md.push(table(['Phase', 'Backend', 'req/s', 'p50, ms', 'p99, ms', 'Backend CPU, cores', 'k6 CPU, cores', 'Bad'], closed.flatMap((k) => bs.filter((b) => a.http[b].phases[k]).map((b) => {
      const p = a.http[b].phases[k];
      const [label, sub] = phaseLabel(k);
      return [`${label}, ${sub}`, LABEL[b], `${fmt.int(p.rps)}${dagger(a, b, k)}`, fmt.ms(p.latencyMs.p50), fmt.ms(p.latencyMs.p99), fmt.cores(p.backendCpuCores), fmt.cores(p.loadgenCpuCores), `${p.badResponses}`];
    }))), '');
    if (limitNote) md.push(limitNote, '');
    charts['http-throughput'] = (theme) => groupedBars({
      theme,
      title: 'HTTP throughput',
      subtitle: `Requests per second at 2 vCPUs and at 1 vCPU (k6, closed model, ${env?.mode ?? ''} mode${r.http.passes ? `, median of ${r.http.passes.count} passes` : ''}). Higher is better.`,
      groups: closed.map((k) => {
        const [label, sublabel] = phaseLabel(k);
        return { label, sublabel, values: Object.fromEntries(bs.map((b) => [b, a.http[b].phases[k]?.rps])) };
      }),
      format: fmt.rps,
      axisFormat: (v) => (v >= 1000 ? `${v / 1000}k` : `${v}`),
      note: anyLimited ? `${bs.flatMap((b) => closed.filter((k) => a.limited(b, k)).map((k) => `${LABEL[b]} ${phaseLabel(k)[0].split(' ')[0]} at ${vcpus(k.split('|')[0])}`)).join(', ')}: at least ${LIMIT * 100}% of the load generator's ceiling, a lower bound.` : undefined,
    });
    md.push(chartRef('http-throughput', imagePrefix, 'HTTP throughput per backend at 2 vCPUs and 1 vCPU'), '');

    const passCount = r.http?.passes?.count;
    if (passCount > 1) {
      md.push(`### Spread across the ${passCount} passes`, '');
      const orders = r.http.passes.orders.map((o, i) => `${i + 1}: ${o.map((b) => LABEL[b]).join(' → ')}`);
      md.push(`Each throughput, latency, CPU and memory value is the median of ${passCount} independent passes, each with fresh containers and the backends in a different order (${orders.join('; ')}). The range shows the lowest and highest pass; the spread is (highest − lowest) / median. CPU time per request is derived: backend CPU time divided by the requests served.`, '');
      md.push(table(['Backend', 'vCPUs', '`GET` req/s, range', '`POST /api/calculate` req/s, range', 'Spread, `GET`', 'Spread, calculation', 'CPU per `GET`, µs', 'CPU per calculation, µs'], bs.flatMap((b) => cpusList.filter((c) => a.http[b].phases[`${c}|calculate_c32`]?.passes).map((c) => {
        const g = a.http[b].phases[`${c}|programs_c32`];
        const k = a.http[b].phases[`${c}|calculate_c32`];
        return [LABEL[b], `${c}`, passRange(g.passes.rps, fmt.int) + dagger(a, b, `${c}|programs_c32`), passRange(k.passes.rps, fmt.int) + dagger(a, b, `${c}|calculate_c32`), pctFmt(spreadOf(g.passes.rps)), pctFmt(spreadOf(k.passes.rps)), cpuPer(g).toFixed(1), cpuPer(k).toFixed(1)];
      }))), '');
    }

    if (cpusList.includes(1) && cpusList.includes(2)) {
      md.push('### Scaling from 1 to 2 vCPUs', '');
      md.push(`Scaling efficiency: the throughput at 2 vCPUs divided by twice the throughput at 1 vCPU, computed for each pass (1.00 would be linear; 0.50 means the second vCPU added nothing). It describes each stack in its measured configuration, not its language: how many processes or threads serve requests is a configuration choice ([methodology](${docsPrefix}methodology.md#1-and-2-vcpus)).`, '');
      md.push(table(['Backend', 'Calculation, 1 vCPU, req/s', 'Calculation, 2 vCPUs, req/s', 'Efficiency, calculation', 'Efficiency, `GET`', 'CPU per calculation, 1 → 2 vCPUs, µs'], bs.filter((b) => a.http[b].phases['1|calculate_c32']).map((b) => {
        const eff = (k) => a.ratio(b, `2|${k}`, `1|${k}`, (x, y) => x / (2 * y));
        const show = (e) => (e ? `${e[0].toFixed(2)} (${e[1].toFixed(2)}–${e[2].toFixed(2)})` : '–');
        return [LABEL[b], fmt.int(a.http[b].phases['1|calculate_c32'].rps), fmt.int(a.http[b].phases['2|calculate_c32'].rps), show(eff('calculate_c32')), `${show(eff('programs_c32'))}${dagger(a, b, '2|programs_c32')}`, `${cpuPer(a.http[b].phases['1|calculate_c32']).toFixed(1)} → ${cpuPer(a.http[b].phases['2|calculate_c32']).toFixed(1)}`];
      })), '');
    }

    const windows = keys.filter((k) => /\|warm_calc_\d+$/.test(k));
    if (windows.length) {
      const session = (c) => r.http.config.sessions.find((x) => x.cpus === c);
      const startOf = (c, name) => { let t0 = 0; for (const p of session(c).phases) { if (p.name === name) return t0; t0 += p.duration + r.http.config.gap; } return null; };
      const names = [...new Set(windows.map((k) => k.split('|')[1]))];
      const c0 = cpusList[0];
      md.push('### Warm-up', '');
      md.push(`Before the measured phases every session ran ${session(c0).phases[0].duration} s of mixed load and then ${names.length} windows of ${session(c0).phases[1].duration} s of calculations with 32 connections. The table shows each window's throughput as a share of the measured calculation phase, which starts about ${Math.round(startOf(c0, 'calculate_c32'))} s after the load began (the median of the passes). "Last three windows" is the largest spread of the last three windows in any pass; "drift" compares the measured phase with the median of the last three windows (the median of the passes, with the lowest and highest). Values near 100% and a small spread mean the runtime had reached a steady state.`, '');
      const last3 = names.slice(-3);
      md.push(table(['Backend', 'vCPUs', ...names.map((n) => `${Math.round(startOf(c0, n))}–${Math.round(startOf(c0, n) + session(c0).phases[1].duration)} s`), 'Last three windows, largest spread', 'Drift after the windows'], bs.flatMap((b) => cpusList.filter((c) => a.http[b].phases[`${c}|warm_calc_1`]).map((c) => {
        const calc = a.http[b].phases[`${c}|calculate_c32`];
        const n = calc.passes?.rps.length ?? 1;
        const rps = (name, i) => { const p = a.http[b].phases[`${c}|${name}`]; return p.passes ? p.passes.rps[i] : p.rps; };
        const per = Array.from({ length: n }, (_, i) => i);
        const spreads = per.map((i) => spreadOf(last3.map((w) => rps(w, i))));
        const drifts = per.map((i) => rps('calculate_c32', i) / median(last3.map((w) => rps(w, i))) - 1);
        return [LABEL[b], `${c}`, ...names.map((w) => pctFmt(median(per.map((i) => rps(w, i) / rps('calculate_c32', i))))), pctFmt(Math.max(...spreads)), `${signed(median(drifts))} (${signed(Math.min(...drifts))} to ${signed(Math.max(...drifts))})`];
      }))), '');
      md.push(`The curves of both reference runs as charts, the JVM's late step and its memory under load: [Warm-up](${docsPrefix}warm-up.md).`, '');
    }

    for (const open of opens) {
      const [, latencySub] = phaseLabel(open);
      md.push(`### Latency at a ${latencySub}`, '');
      md.push('Open model: requests arrive at a fixed rate whatever the response time, so queueing shows in the latency. The percentiles are the median of the passes; the p99 range shows the lowest and highest pass.', '');
      md.push(table(['Backend', 'Achieved req/s', 'p50, ms', 'p90, ms', 'p99, ms', 'p99 range, ms', 'Max, ms', 'Dropped', 'Backend CPU, cores'], bs.filter((b) => a.http[b].phases[open]).map((b) => {
        const p = a.http[b].phases[open];
        return [LABEL[b], fmt.int(p.rps), fmt.ms(p.latencyMs.p50), fmt.ms(p.latencyMs.p90), fmt.ms(p.latencyMs.p99), passRange(p.passes?.p99, fmt.ms), fmt.ms(p.latencyMs.max), `${p.droppedIterations}`, fmt.cores(p.backendCpuCores)];
      })), '');
      // Values this low are not a ranking: say so next to the table, with the stacks above 2 ms named.
      const p99s = (b) => a.http[b].phases[open].passes?.p99 ?? [a.http[b].phases[open].latencyMs.p99];
      const present = bs.filter((b) => a.http[b].phases[open]);
      const over = present.filter((b) => Math.max(...p99s(b)) >= 2);
      const overText = over.map((b) => `${LABEL[b]} (${passRange(p99s(b), fmt.ms)} ms, ${Math.min(...p99s(b)) >= 2 ? 'every pass' : 'at least one pass'})`);
      md.push(`The study does not rank p99 values under 2 ms at this load: differences of tenths of a millisecond say little about a real service ([methodology](${docsPrefix}methodology.md#http)). ${over.length ? `Above 2 ms: ${overText.join(', ')}; every other backend stayed under 2 ms in every pass.` : 'Every backend stayed under 2 ms in every pass.'}`, '');
    }
    const latencyKeys = opens.length ? opens : ['2|calculate_c32'];
    charts['http-latency'] = (theme) => groupedBars({
      theme,
      title: opens.length ? 'Latency at a fixed request rate' : 'Latency, POST /api/calculate, 32 connections',
      subtitle: `${opens.length ? 'Open model, POST /api/calculate' : 'Closed model'}, median of the passes. Lower is better.`,
      groups: latencyKeys.flatMap((k) => ['p50', 'p99'].map((q) => ({ label: q, sublabel: opens.length ? phaseLabel(k)[1].replace('fixed ', '') : '', values: Object.fromEntries(bs.map((b) => [b, a.http[b].phases[k]?.latencyMs[q]])) }))),
      format: (v) => `${fmt.ms(v)} ms`,
      axisFormat: (v) => `${v} ms`,
    });
    md.push(chartRef('http-latency', imagePrefix, 'Latency percentiles at a fixed request rate'), '');

    if (Object.keys(a.baseline).length) {
      md.push('### Load generator check', '');
      md.push(`The same k6 phases against nginx returning the same bytes on the backend vCPUs (2 vCPUs): the ceiling of the load generator. The share is each backend's throughput divided by the ceiling of the same pass (the median of the passes). A backend at ${LIMIT * 100}% or more of the ceiling is marked †: its value shows the load generator's limit as much as its own, so it is a lower bound.`, '');
      md.push(table(['Phase', 'nginx req/s', 'nginx range', 'k6 CPU, cores', 'Best backend', 'Its share of the ceiling'], Object.entries(a.baseline).map(([name, p]) => {
        const best = bs.reduce((x, b) => ((a.http[b].phases[`2|${name}`]?.rps ?? 0) > (a.http[x].phases[`2|${name}`]?.rps ?? 0) ? b : x), bs[0]);
        const [label, sub] = phaseLabel(`2|${name}`);
        return [`${label}, ${sub}`, fmt.int(p.rps), passRange(p.passes?.rps, fmt.int), fmt.cores(p.loadgenCpuCores), `${LABEL[best]}, ${fmt.int(a.http[best].phases[`2|${name}`]?.rps)}`, pctFmt(a.share(best, name))];
      })), '');
      if (r.headroom) {
        const hb = Object.keys(a.headroom);
        md.push(`**Headroom check.** In every pass ${hb.map((b) => LABEL[b]).join(', ')} and the nginx ceiling were measured again at 2 vCPUs with k6 on vCPUs ${r.headroom.layout.loadgen} instead of ${r.http.layout.loadgen}. If more load-generator CPU raised these numbers, the main measurement would be limited by k6 alone. Median of the passes, with the range:`, '');
        const cell = (p) => (p ? `${fmt.int(p.rps)} (${passRange(p.passes?.rps, fmt.int)})` : '–');
        md.push(table(['Phase', `nginx, k6 on ${r.http.layout.loadgen}`, `nginx, k6 on ${r.headroom.layout.loadgen}`, ...hb.flatMap((b) => [`${LABEL[b]}, k6 on ${r.http.layout.loadgen}`, `${LABEL[b]}, k6 on ${r.headroom.layout.loadgen}`]), `k6 CPU, cores (${r.headroom.layout.loadgen})`], Object.keys(a.baseline).map((name) => {
          const [label, sub] = phaseLabel(`2|${name}`);
          return [`${label}, ${sub}`, cell(a.baseline[name]), cell(a.headroomBaseline[name]), ...hb.flatMap((b) => [cell(a.http[b].phases[`2|${name}`]), cell(a.headroom[b][name])]), fmt.cores(a.headroomBaseline[name]?.loadgenCpuCores)];
        })), '');
      }
    }

    md.push('## Memory and cold start', '');
    const nStarts = a.http[bs[0]].coldStarts.length;
    md.push(`Memory as \`docker stats\` reports it: the container's cgroup \`memory.current\` minus \`inactive_file\` (anonymous memory, active page cache, shared memory and kernel memory stay in). ${r.http.memory} limit, runtime defaults. Idle: after start-up and the first requests; under load: the highest one-second sample during the measured phases (after the warm-up).${r.http.passes ? ' Both are the median of the passes.' : ''} Cold start: \`docker run\` to the first successful \`GET /api/programs\`, polled every 5 ms (${nStarts > 1 ? `${nStarts} starts per CPU limit${r.http.passes ? ', one per pass' : ''}, median and range` : '1 start'}); it includes Docker creating the container. First calculation: the first \`POST /api/calculate\` right after.`, '');
    // Whether the page-cache effect showed: the largest difference of idle memory between the two limits.
    const idleGap = Math.max(0, ...bs.map((b) => Math.abs((a.http[b].byCpus[2]?.idleMemory ?? 0) - (a.http[b].byCpus[1]?.idleMemory ?? 0))));
    if (cpusList.includes(1) && cpusList.includes(2) && idleGap < 10 * 2 ** 20) md.push(`**Memory at 1 and 2 vCPUs.** Here the idle values at the two limits differ by at most ${fmt.mib(idleGap)} MiB for every backend, so the order of the run did not change them. The comparisons use the 1-vCPU values, as for the main reference, where the 2-vCPU values depended on the order of the run ([methodology](${docsPrefix}methodology.md#memory)).`, '');
    else if (cpusList.includes(1) && cpusList.includes(2)) md.push(`**Compare memory at 1 vCPU.** The metric includes file-backed pages (the image's binaries and libraries) charged to the container that first reads them into the page cache. Each 1-vCPU session ran right after the same image's 2-vCPU session, so its files were already cached; the 2-vCPU session sometimes had to read them and was charged for them, depending on what earlier sessions had evicted. The 2-vCPU memory values therefore depend on the order of the run, and so may the 2-vCPU cold starts, which read those files from disk when they were not cached ([methodology](${docsPrefix}methodology.md#memory)).`, '');
    md.push(table(['Backend', ...cpusList.flatMap((c) => [`Idle, ${vcpus(c)}, MiB`, `Under load, ${vcpus(c)}, MiB`]), ...cpusList.map((c) => `Cold start, ${vcpus(c)}, ms`), 'First calculation, 2 vCPUs, ms'], bs.map((b) => {
      const h = a.http[b];
      const st = (c) => { const x = h.byCpus[c]; return x ? `${fmt.ms(x.coldStart)}${x.coldStarts.length > 1 ? ` (${passRange(x.coldStarts, fmt.ms)})` : ''}` : '–'; };
      return [LABEL[b], ...cpusList.flatMap((c) => [fmt.mib(h.byCpus[c]?.idleMemory), fmt.mib(h.byCpus[c]?.loadMemory)]), ...cpusList.map(st), fmt.ms(h.firstCalculation)];
    })), '');
    const memCpus = a.http[bs[0]].memoryCpus ?? cpusList[0];
    charts.memory = (theme) => groupedBars({
      theme,
      title: 'Container memory',
      subtitle: `MiB at ${vcpus(memCpus)}, 1 GiB limit, runtime defaults${r.http.passes ? ', median of the passes' : ''}. Lower is better.`,
      groups: [['idleMemory', 'Idle'], ['loadMemory', 'Under load']].map(([k, label]) => ({ label, sublabel: vcpus(memCpus), values: Object.fromEntries(bs.map((b) => [b, a.http[b].byCpus[memCpus]?.[k] / 2 ** 20])) })),
      format: (v) => `${v.toFixed(v >= 100 ? 0 : 1)} MiB`,
      axisFormat: (v) => `${v}`,
    });
    charts.startup = (theme) => groupedBars({
      theme,
      title: 'Cold start: docker run to the first successful response',
      subtitle: 'Milliseconds, including Docker creating the container. Lower is better.',
      groups: cpusList.map((c) => ({ label: 'First response', sublabel: vcpus(c), values: Object.fromEntries(bs.map((b) => [b, a.http[b].byCpus[c]?.coldStart])) })),
      format: (v) => `${fmt.ms(v)} ms`,
      axisFormat: (v) => `${v}`,
    });
    md.push(chartRef('memory', imagePrefix, 'Container memory idle and under load'), '', chartRef('startup', imagePrefix, 'Cold start time'), '');
  }

  if (present(a.compute).length) {
    const c = r.compute;
    const cb = present(a.compute);
    md.push('## Financial calculations in-process', '');
    const runs = a.compute[cb[0]].runs;
    md.push(`Each backend's domain code called in a loop, no HTTP: warm-up ${c.config.warmupSeconds} s, then ${c.config.samples} samples of at least ${c.config.minSampleMs} ms per workload, ${c.config.annuities} payments and ${c.config.applications} applications from a fixed seed${runs > 1 ? `, in ${words[runs] ?? runs} runs (one per pass, a fresh container each)` : ''}. Every checksum equals the oracle's. vCPUs ${c.cpuset}; the parallel workload uses ${c.threads} threads. Microseconds per operation: ${runs > 1 ? "the median of the runs' medians" : 'median'}, with the fastest and slowest sample${runs > 1 ? ' of all runs' : ''}.`, '');
    md.push(table(['Workload', ...cb.map((b) => `${LABEL[b]}, µs`)], Object.keys(WORKLOAD).map((w) => [`${WORKLOAD[w][0]} (${WORKLOAD[w][1]})`, ...cb.map((b) => {
      const x = a.compute[b].workloads[w];
      return `${fmt.us(x.ns)} (${fmt.us(x.min)}–${fmt.us(x.max)})`;
    })])), '');
    md.push(table(['', ...cb.map((b) => LABEL[b])], [
      ['Decimal type', ...cb.map((b) => a.compute[b].library)],
      ['Allocated per payment, bytes', ...cb.map((b) => (a.compute[b].workloads.annuity_batch.alloc == null ? 'not measurable' : fmt.int(a.compute[b].workloads.annuity_batch.alloc)))],
      [`Speed-up with ${c.threads} threads`, ...cb.map((b) => `${a.compute[b].speedup.toFixed(1)}×`)],
      ['Runtime', ...cb.map((b) => a.compute[b].runtime)],
      ['Garbage collector', ...cb.map((b) => a.compute[b].gc ?? 'runtime default')],
    ]), '');
    charts.compute = (theme) => groupedBars({
      theme,
      title: 'Financial calculations in-process',
      subtitle: 'Microseconds per operation, log scale. Lower is better. Compares decimal types and runtimes, not languages.',
      groups: Object.keys(WORKLOAD).map((w) => ({ label: WORKLOAD[w][0], sublabel: WORKLOAD[w][1], values: Object.fromEntries(cb.map((b) => [b, a.compute[b].workloads[w].ns / 1000])) })),
      format: (v) => `${v >= 10 ? v.toFixed(1) : v.toFixed(2)} µs`,
      axisFormat: (v) => (v >= 1 ? `${v} µs` : `${Math.round(v * 1000)} ns`),
      log: true,
    });
    md.push(chartRef('compute', imagePrefix, 'Time per financial operation, log scale'), '');
  }

  if (r.footprint) {
    const f = r.footprint.backends;
    const fb = present(f);
    md.push('## Footprint', '');
    md.push(table(['Backend', 'Image, MB', 'Base image', 'Artifact', 'Artifact, MB', 'Files'], fb.map((b) => [LABEL[b], fmt.mb(f[b].imageBytes), `\`${f[b].baseImage}\``, f[b].artifact, fmt.mb(f[b].artifactBytes), fmt.int(f[b].artifactFiles)])), '');
    charts.footprint = (theme) => groupedBars({
      theme,
      title: 'Production image size',
      subtitle: 'MB, uncompressed (docker image inspect). Lower is better.',
      groups: [{ label: 'Image', values: Object.fromEntries(fb.map((b) => [b, f[b].imageBytes / 1e6])) }, { label: 'Application artifact', values: Object.fromEntries(fb.map((b) => [b, f[b].artifactBytes / 1e6])) }],
      format: (v) => `${v.toFixed(v >= 100 ? 0 : 1)} MB`,
      axisFormat: (v) => `${v}`,
    });
    md.push(chartRef('footprint', imagePrefix, 'Production image and artifact size'), '');
  }

  if (r.code) {
    const d = r.code.backends;
    const db = present(d);
    const bt = r.build?.backends ?? {};
    md.push('## Code, dependencies and build', '');
    md.push(`Lines without blanks and comments (cloc ${r.code.cloc ?? ''}); main code excludes tests and the benchmark harness.${r.build ? ' Build times: a fresh SDK container, dependencies already downloaded, no build daemon running before the clean build.' : ' Build times were not measured in this run (`make benchmark-build` adds them).'}`, '');
    md.push(table(['', ...db.map((b) => LABEL[b])], [
      ['Main code', ...db.map((b) => fmt.int(d[b].linesOfCode?.main))],
      ['– domain', ...db.map((b) => fmt.int(d[b].linesOfCode?.domain))],
      ['– HTTP, contract, validation', ...db.map((b) => fmt.int(d[b].linesOfCode?.api))],
      ['– store and start-up', ...db.map((b) => fmt.int((d[b].linesOfCode?.store ?? 0) + (d[b].linesOfCode?.entry ?? 0)))],
      ['Tests', ...db.map((b) => fmt.int(d[b].linesOfCode?.tests))],
      ['Build configuration files (lines)', ...db.map((b) => `${d[b].buildFiles.count} (${d[b].buildFiles.nonBlankLines})`)],
      ['Direct production dependencies', ...db.map((b) => `${d[b].directDependencies.length}`)],
      ...(r.build ? [
        ['Third-party packages shipped', ...db.map((b) => fmt.int(bt[b]?.shippedPackages))],
        ['Clean build, s', ...db.map((b) => fmt.s(bt[b]?.coldBuildMs?.median))],
        ['Rebuild after a domain edit, s', ...db.map((b) => fmt.s(bt[b]?.incrementalBuildMs?.median))],
        ['Test suite, s', ...db.map((b) => fmt.s(bt[b]?.testMs?.median))],
      ] : []),
    ]), '');
    md.push('Direct dependencies: ' + db.map((b) => `${LABEL[b]}: ${d[b].directDependencies.map((x) => `\`${x}\``).join(', ')}`).join('; ') + '.', '');
  }
  return { markdown: md.join('\n'), charts };
}

function writeCsv(dir, r) {
  mkdirSync(join(dir, 'csv'), { recursive: true });
  if (r.http) {
    const head = ['backend', 'cpus', 'phase', 'endpoint', 'model', 'concurrency', 'rate', 'duration_s', 'requests', 'rps', 'p50_ms', 'p90_ms', 'p95_ms', 'p99_ms', 'max_ms', 'bad_responses', 'failed_rate', 'dropped', 'backend_cpu_cores', 'backend_mem_max_bytes', 'loadgen_cpu_cores'];
    const line = (name, cpus, p) => [name, cpus, p.name, p.endpoint, p.model, p.concurrency, p.rate, p.durationSeconds, p.requests, p.rps, p.latencyMs.p50, p.latencyMs.p90, p.latencyMs.p95, p.latencyMs.p99, p.latencyMs.max, p.badResponses, p.failedRate, p.droppedIterations, p.backendCpuCores ?? '', p.backendMemoryMaxBytes ?? '', p.loadgenCpuCores];
    const sets = [['', r.http], ...(r.headroom ? [['headroom:', r.headroom]] : [])];
    const rows = [head];
    const perPass = [['backend', 'cpus', 'phase', 'pass', 'rps', 'p99_ms', 'max_ms', 'dropped', 'backend_cpu_cores', 'backend_mem_max_bytes']];
    const passRows = (name, cpus, p) => p.passes?.rps.forEach((x, i) => perPass.push([name, cpus, p.name, i + 1, x, p.passes.p99[i], p.passes.max[i], p.passes.droppedIterations[i], p.passes.backendCpuCores[i] ?? '', p.passes.backendMemoryMaxBytes[i] ?? '']));
    for (const [prefix, h] of sets) {
      for (const [b, e] of Object.entries(h.backends)) for (const s of e.sessions) for (const p of s.phases) { rows.push(line(prefix + b, s.cpus, p)); passRows(prefix + b, s.cpus, p); }
      for (const p of h.baseline?.phases ?? []) { rows.push(line(`${prefix}nginx-baseline`, 2, p)); passRows(`${prefix}nginx-baseline`, 2, p); }
    }
    writeFileSync(join(dir, 'csv/http.csv'), csv(rows));
    if (perPass.length > 1) writeFileSync(join(dir, 'csv/http-passes.csv'), csv(perPass));
    const starts = [['backend', 'cpus', 'pass', 'ready_ms', 'first_calculate_ms']];
    const mem = [['backend', 'cpus', 'pass', 'idle_bytes', 'max_under_load_bytes']];
    const a = aggregate(r);
    for (const [b, e] of Object.entries(r.http.backends)) {
      for (const s of e.sessions) {
        const ready = s.passes?.readyMs ?? [s.readyMs];
        const first = s.passes?.firstCalculateMs ?? [s.firstCalculateMs];
        ready.forEach((x, i) => starts.push([b, s.cpus, i + 1, x, first[i] ?? '']));
        const sum = a.http[b].byCpus[s.cpus];
        sum.idleMemoryPasses.forEach((x, i) => mem.push([b, s.cpus, i + 1, x, sum.loadMemoryPasses[i]]));
      }
    }
    writeFileSync(join(dir, 'csv/cold-start.csv'), csv(starts));
    writeFileSync(join(dir, 'csv/memory.csv'), csv(mem));
  }
  if (r.compute) {
    const rows = [['backend', 'run', 'workload', 'threads', 'sample', 'ns_per_op', 'alloc_bytes_per_op']];
    for (const [b, runs] of Object.entries(r.compute.backends)) runs.forEach((run, i) => run.workloads.forEach((w) => w.nsPerOp.forEach((ns, j) => rows.push([b, i + 1, w.name, w.threads, j + 1, ns, w.allocBytesPerOp]))));
    writeFileSync(join(dir, 'csv/compute.csv'), csv(rows));
  }
  if (r.footprint) {
    const rows = [['backend', 'image_bytes', 'base_image', 'artifact', 'artifact_bytes', 'artifact_files']];
    for (const [b, f] of Object.entries(r.footprint.backends)) rows.push([b, f.imageBytes, f.baseImage, f.artifact, f.artifactBytes, f.artifactFiles]);
    writeFileSync(join(dir, 'csv/footprint.csv'), csv(rows));
  }
  if (r.code) {
    const rows = [['backend', 'main_loc', 'domain_loc', 'api_loc', 'store_loc', 'entry_loc', 'test_loc', 'build_files', 'direct_dependencies', 'shipped_packages', 'clean_build_ms', 'rebuild_ms', 'test_ms']];
    for (const [b, d] of Object.entries(r.code.backends)) {
      const bt = r.build?.backends?.[b];
      rows.push([b, d.linesOfCode?.main, d.linesOfCode?.domain, d.linesOfCode?.api, d.linesOfCode?.store, d.linesOfCode?.entry, d.linesOfCode?.tests, d.buildFiles.count, d.directDependencies.length, bt?.shippedPackages, bt?.coldBuildMs?.median, bt?.incrementalBuildMs?.median, bt?.testMs?.median]);
    }
    writeFileSync(join(dir, 'csv/code.csv'), csv(rows));
  }
}

// --- head-to-head pages (docs/compare/<a>-vs-<b>.md) ---------------------------------

// Page slugs of the stacks, in the alphabetical order used for the file names.
export const PAIR_STACKS = {
  csharp: { key: 'dotnet', label: 'C# (.NET)' },
  go: { key: 'go', label: 'Go' },
  java: { key: 'java', label: 'Java' },
  kotlin: { key: 'kotlin', label: 'Kotlin' },
  nodejs: { key: 'nest', label: 'Node.js (NestJS)' },
  php: { key: 'php', label: 'PHP' },
  python: { key: 'python', label: 'Python' },
  rust: { key: 'rust', label: 'Rust' },
};

/**
 * The generated parts of a head-to-head page: the table and the statements that read numbers
 * from it. Two measured values count as a tie when their ranges overlap (HTTP: the passes;
 * in-process: the samples) or, for latencies at the fixed rate, when both are under 2 ms;
 * counts (image size, code, dependencies) and single measurements (build and test times) within 10%
 * are "about the same".
 */
function pairData(r, a, x, y) {
  const ph = (b, k) => a.http[b]?.phases[k];
  const open = Object.keys(a.http.go?.phases ?? {}).find((k) => k.startsWith('2|') && k.includes('_rate'));
  const lx = PAIR_STACKS[x].label;
  const ly = PAIR_STACKS[y].label;
  const bx = PAIR_STACKS[x].key;
  const by = PAIR_STACKS[y].key;
  const range = (xs) => (xs?.length ? [Math.min(...xs), Math.max(...xs)] : null);
  const rows = [];
  const add = (id, label, get, format, better, rangeOf, rule, limitOf) => {
    const vx = get(bx);
    const vy = get(by);
    if (!ok(vx) && !ok(vy)) return;
    let verdict = '–';
    let q = null;
    let winner = null;
    if (ok(vx) && ok(vy)) {
      const [hi, lo, hiLabel, loLabel] = vx >= vy ? [vx, vy, lx, ly] : [vy, vx, ly, lx];
      const [rx, ry] = [rangeOf?.(bx), rangeOf?.(by)];
      q = lo > 0 ? hi / lo : null;
      const ratioText = q == null ? '' : (q >= 10 ? Math.round(q) : q < 1.1 ? q.toFixed(2) : q.toFixed(1)) + '×';
      if (vx === vy) verdict = 'same';
      else if (rule === 'under2' && hi < 2) verdict = 'both under 2 ms';
      else if (rx && ry && rx[0] <= ry[1] && ry[0] <= rx[1]) verdict = 'ranges overlap';
      else if ((rule === 'count' || rule === 'single') && q < 1.1) verdict = 'about the same';
      else {
        winner = better === 'higher' ? hiLabel : better === 'lower' ? loLabel : hiLabel;
        verdict = better === 'higher' ? `${hiLabel} ${ratioText} higher` : better === 'lower' ? `${loLabel} ${ratioText} lower` : `${hiLabel} ${ratioText} more`;
      }
    }
    const limited = [limitOf?.(bx), limitOf?.(by)];
    rows.push({ id, cells: [label, format(vx) + (limited[0] ? ' †' : ''), format(vy) + (limited[1] ? ' †' : ''), verdict], vx, vy, q, winner, verdict, limited: limited.some(Boolean), limitedBy: [limited[0] && lx, limited[1] && ly].filter(Boolean) });
  };
  const httpRange = (k, f) => (b) => range(ph(b, k)?.passes?.[f]);
  const cpuRange = (k) => (b) => { const p = ph(b, k); return p?.passes ? range(p.passes.backendCpuCores.map((c, i) => (c * 1e6) / p.passes.rps[i])) : null; };
  const lim = (k) => (b) => a.limited(b, k);
  const one = ph('go', '1|calculate_c32');
  add('get', 'Throughput, `GET /api/programs`, 2 vCPUs, req/s', (b) => ph(b, '2|programs_c32')?.rps, fmt.int, 'higher', httpRange('2|programs_c32', 'rps'), null, lim('2|programs_c32'));
  add('calc', 'Throughput, `POST /api/calculate`, 2 vCPUs, req/s', (b) => ph(b, '2|calculate_c32')?.rps, fmt.int, 'higher', httpRange('2|calculate_c32', 'rps'), null, lim('2|calculate_c32'));
  if (one) {
    add('get1', 'Throughput, `GET /api/programs`, 1 vCPU, req/s', (b) => ph(b, '1|programs_c32')?.rps, fmt.int, 'higher', httpRange('1|programs_c32', 'rps'));
    add('calc1', 'Throughput, `POST /api/calculate`, 1 vCPU, req/s', (b) => ph(b, '1|calculate_c32')?.rps, fmt.int, 'higher', httpRange('1|calculate_c32', 'rps'));
  }
  add('cpuGet', 'CPU time per `GET`, 2 vCPUs, µs (derived)', (b) => cpuPer(ph(b, '2|programs_c32')), (v) => (ok(v) ? v.toFixed(1) : '–'), 'lower', cpuRange('2|programs_c32'));
  add('cpuCalc', 'CPU time per calculation, 2 vCPUs, µs (derived)', (b) => cpuPer(ph(b, '2|calculate_c32')), (v) => (ok(v) ? v.toFixed(1) : '–'), 'lower', cpuRange('2|calculate_c32'));
  if (open) {
    const rate = phaseLabel(open)[1].replace('fixed ', '');
    add('p99', `p99 latency at ${rate}, ms`, (b) => ph(b, open)?.latencyMs.p99, fmt.ms, 'lower', httpRange(open, 'p99'), 'under2');
  }
  const memAt = a.http.go?.memoryCpus ? `, ${vcpus(a.http.go.memoryCpus)}` : '';
  add('memIdle', `Memory idle${memAt}, MiB`, (b) => a.http[b]?.idleMemory, fmt.mib, 'lower', (b) => range(a.http[b]?.idleMemoryPasses));
  add('memLoad', `Memory under load${memAt}, MiB`, (b) => a.http[b]?.loadMemory, fmt.mib, 'lower', (b) => range(a.http[b]?.loadMemoryPasses));
  add('cold', 'Cold start to first response, 2 vCPUs, ms', (b) => a.http[b]?.coldStart, fmt.ms, 'lower', (b) => range(a.http[b]?.coldStarts));
  if (one) add('cold1', 'Cold start to first response, 1 vCPU, ms', (b) => a.http[b]?.byCpus[1]?.coldStart, fmt.ms, 'lower', (b) => range(a.http[b]?.byCpus[1]?.coldStarts));
  add('pay', 'One annuity payment in-process, µs', (b) => a.compute[b]?.workloads.annuity_single.ns, fmt.us, 'lower', (b) => { const w = a.compute[b]?.workloads.annuity_single; return w ? [w.min, w.max] : null; });
  add('offers', 'Offers for one application in-process, µs', (b) => a.compute[b]?.workloads.offers_batch.ns, fmt.us, 'lower', (b) => { const w = a.compute[b]?.workloads.offers_batch; return w ? [w.min, w.max] : null; });
  add('image', 'Production image, MB', (b) => r.footprint?.backends[b]?.imageBytes, fmt.mb, 'lower', null, 'count');
  add('code', 'Main code, lines', (b) => r.code?.backends[b]?.linesOfCode?.main, fmt.int, 'count', null, 'count');
  add('tests', 'Tests, lines', (b) => r.code?.backends[b]?.linesOfCode?.tests, fmt.int, 'count', null, 'count');
  add('deps', 'Direct production dependencies', (b) => r.code?.backends[b]?.directDependencies.length, fmt.int, 'count', null, 'count');
  add('shipped', 'Third-party packages shipped', (b) => r.build?.backends[b]?.shippedPackages, fmt.int, 'count', null, 'count');
  add('build', 'Clean build, s (single measurement)', (b) => r.build?.backends[b]?.coldBuildMs?.median, fmt.s, 'lower', null, 'single');
  add('testTime', 'Test suite, s (single measurement)', (b) => r.build?.backends[b]?.testMs?.median, fmt.s, 'lower', null, 'single');
  return { rows, lx, ly };
}

export function pairBlock(r, a, x, y, dirName, second) {
  const { rows } = pairData(r, a, x, y);
  // The second machine: the throughput rows and a few others, the same rules for ties.
  const keep = ['get', 'calc', 'get1', 'calc1', 'cpuCalc', 'memIdle', 'cold1', 'pay'];
  const rows2 = second ? keep.map((id) => pairData(second.r, second.a, x, y).rows.find((w) => w.id === id)).filter(Boolean) : [];
  const requests = r.functional ? r.functional.parity.reduce((n, p) => n + p.requests, 0) : null;
  const offers = r.functional ? r.functional.parity.reduce((n, p) => n + p.oracle.offersChecked, 0) : null;
  const passes = r.http?.passes?.count;
  return [
    `<!-- Generated by benchmarks/report.mjs from results/reference/${dirName}/${second ? ` and results/reference/${second.ref.dir}/` : ''}. Do not edit by hand: run make report-reference. -->`,
    '',
    table(['', PAIR_STACKS[x].label, PAIR_STACKS[y].label, 'Difference'], rows.map((row) => row.cells)),
    '',
    `Both stacks on the same vCPUs (2, or 1 where marked) with a 1 GiB limit, production images, runtime defaults${passes ? `; HTTP values are the median of ${passes} independent passes` : ''}. ` +
      'Higher is better for throughput; lower is better for CPU time, latency, memory, start-up, compute time, image size and build times; code size and dependencies are counts, not scores; counts and single measurements (build and test times) within 10% are "about the same". ' +
      '"Ranges overlap" means the lowest and highest pass (or sample) of the two stacks overlap, so the measurements do not separate them; latencies under 2 ms at this load are not ranked.' +
      (requests ? ` Both gave the same answers as the Go reference to all ${fmt.int(requests)} requests of the differential test, and ${fmt.int(offers)} offers matched an exact oracle.` : '') +
      (rows.some((w) => w.limited) ? ` † At least ${LIMIT * 100}% of the load generator's ceiling, or k6 busy on at least ${LIMIT * 100}% of its vCPUs: a lower bound of what the stack could serve ([load generator check](../results.md#load-generator-check)).` : ''),
    ...(rows2.length
      ? ['', `**The same protocol on a second machine:** ${second.ref.label}, ${second.ref.setting} ([results](../${second.ref.page}), [the two machines compared](../platforms.md)). Absolute values differ between the machines; compare the differences.${rows2.some((w) => w.limited) ? ' † as above.' : ''}`, '', table(['', PAIR_STACKS[x].label, PAIR_STACKS[y].label, 'Difference'], rows2.map((row) => row.cells)),
        ...[...new Set([x, y].map((k) => second.ref.notes?.[PAIR_STACKS[k].key]).filter(Boolean))].flatMap((note) => ['', note])]
      : []),
  ].join('\n');
}

/** Statements generated from the same numbers as the table, so text and table cannot disagree. */
export function pairFacts(r, a, x, y, second) {
  const { rows, lx, ly } = pairData(r, a, x, y);
  const row = (id) => rows.find((w) => w.id === id);
  const n = r.http?.passes?.count;
  const basis = n ? `2 vCPUs, median of ${words[n] ?? n} passes` : '2 vCPUs';
  const q = (w) => (w.q >= 10 ? Math.round(w.q) : w.q < 1.1 ? w.q.toFixed(2) : w.q.toFixed(1));
  const out = [];
  const get = row('get');
  const calc = row('calc');
  const say = (w, what, verb) => (w.winner ? `${w.winner} ${verb} ${q(w)}× ${what}` : `${what[0].toUpperCase()}${what.slice(1)}: the ranges of the passes overlap, so the measurements do not separate the two`);
  if (get && calc) {
    const both = get.winner && calc.winner && get.winner === calc.winner;
    out.push(both
      ? `${get.winner} served about ${q(get)}× the \`GET\` requests and ${q(calc)}× the calculations of ${get.winner === lx ? ly : lx} (${basis}).`
      : `\`GET\`: ${get.winner ? `${get.winner} served about ${q(get)}× more requests` : 'the ranges of the passes overlap'}; calculations: ${calc.winner ? `${calc.winner} served about ${q(calc)}× more` : 'the ranges of the passes overlap'} (${basis}).`);
  }
  for (const w of [get, calc].filter((x) => x?.limited)) out.push(`${w.limitedBy.join(' and ')} reached ${LIMIT * 100}% or more of the load generator's ceiling for ${w.id === 'get' ? '`GET`' : 'calculations'} at 2 vCPUs (†): that value is a lower bound, and so is the ratio when that stack is the faster one.`);
  const get1 = row('get1');
  const calc1 = row('calc1');
  if (get1 && calc1) {
    const both = get1.winner && calc1.winner && get1.winner === calc1.winner;
    out.push(both
      ? `With 1 vCPU: ${get1.winner} served about ${q(get1)}× the \`GET\` requests and ${q(calc1)}× the calculations.`
      : `With 1 vCPU: \`GET\` ${get1.winner ? `${get1.winner} about ${q(get1)}× more` : 'ranges overlap'}; calculations ${calc1.winner ? `${calc1.winner} about ${q(calc1)}× more` : 'ranges overlap'}.`);
  }
  const cpu = row('cpuCalc');
  if (cpu) out.push(cpu.winner ? `Per calculation request ${cpu.winner} used ${q(cpu)}× less CPU time (${cpu.cells[1]} against ${cpu.cells[2]} µs for ${lx} and ${ly}), a measure of efficiency that does not reward using more cores.` : `CPU time per calculation request was about the same (${cpu.cells[1]} and ${cpu.cells[2]} µs).`);
  const pay = row('pay');
  if (pay) out.push(pay.winner ? `In-process, one payment took ${pay.cells[1]} µs with ${lx}'s decimal type and ${pay.cells[2]} µs with ${ly}'s (${q(pay)}×; see [why](../financial-arithmetic.md#why-the-speed-differs-so-much)).` : `In-process, one payment took about the same time (${pay.cells[1]} and ${pay.cells[2]} µs).`);
  const mem = row('memIdle');
  const cold = row('cold');
  const cold1 = row('cold1');
  const coldText = (w, at) => `${w.cells[1]} against ${w.cells[2]} ms at ${at}${w.winner ? '' : ' (the ranges overlap)'}`;
  if (mem && cold) out.push(`Idle memory${memAtText(a)}: ${mem.cells[1]} against ${mem.cells[2]} MiB; cold start: ${coldText(cold, '2 vCPUs')}${cold1 ? `, ${coldText(cold1, '1 vCPU')}` : ''}.`);
  const p99 = row('p99');
  if (p99) out.push(p99.verdict === 'both under 2 ms' ? `At 2,000 requests per second (2 vCPUs) both had a median p99 under 2 ms here (${p99.cells[1]} and ${p99.cells[2]} ms); latencies this low are not ranked.` : `At 2,000 requests per second the p99 was ${p99.cells[1]} against ${p99.cells[2]} ms (${p99.verdict}).`);
  if (second) {
    // Same result: the same stack ahead, or overlapping ranges on both machines.
    const rows2 = pairData(second.r, second.a, x, y).rows;
    const cmp = [['get', '`GET` at 2 vCPUs'], ['calc', 'calculations at 2 vCPUs'], ['get1', '`GET` at 1 vCPU'], ['calc1', 'calculations at 1 vCPU']]
      .map(([id, what]) => ({ what, m: row(id), s: rows2.find((w) => w.id === id) })).filter((c) => c.m && c.s);
    const desc = (w) => (w.winner ? `${w.winner} ${q(w)}×${w.limited ? ' †' : ''}` : 'ranges overlap');
    const differ = cmp.filter((c) => c.m.winner !== c.s.winner);
    const num = (k) => (k === 0 ? 'none' : words[k]);
    // "The same result" means only the same stack ahead (or overlapping ranges on both machines); the size of
    // the difference is given for both machines, because it can change a lot.
    const both = (c) => (!c.m.winner && !c.s.winner ? `${c.what}: ranges overlap on both` : `${c.what}: here ${desc(c.m)}, there ${desc(c.s)}`);
    if (cmp.length) out.push(differ.length === 0
      ? `On the second machine (${second.ref.label}) the same stack was ahead, or the ranges overlapped on both machines, in all ${words[cmp.length]} throughput measurements; the size of the difference: ${cmp.map(both).join('; ')}.`
      : `On the second machine (${second.ref.label}) the same stack was ahead, or the ranges overlapped on both machines, in ${num(cmp.length - differ.length)} of the ${words[cmp.length]} throughput measurements; different: ${differ.map(both).join('; ')}; the same: ${cmp.filter((c) => !differ.includes(c)).map(both).join('; ')}.`);
  }
  return out.map((t) => `- ${t}`).join('\n');
}

const memAtText = (a) => (a.http.go?.memoryCpus ? ` at ${vcpus(a.http.go.memoryCpus)}` : '');

/** Fills the generated part of every head-to-head page in docs/compare/. */
function publishPairs(r, a, dirName, second) {
  const dir = join(repo, 'docs/compare');
  if (!existsSync(dir)) return 0;
  const [begin, end] = ['<!-- pair:begin -->', '<!-- pair:end -->'];
  let count = 0;
  for (const file of readdirSync(dir).filter((f) => /^[a-z]+-vs-[a-z]+\.md$/.test(f))) {
    const [x, y] = file.replace(/\.md$/, '').split('-vs-');
    if (!PAIR_STACKS[x] || !PAIR_STACKS[y]) throw new Error(`docs/compare/${file}: unknown stack`);
    const path = join(dir, file);
    const page = readFileSync(path, 'utf8');
    const i = page.indexOf(begin);
    const j = page.indexOf(end);
    if (i < 0 || j < i) throw new Error(`docs/compare/${file}: the ${begin} … ${end} markers are missing`);
    let next = `${page.slice(0, i + begin.length)}\n${pairBlock(r, a, x, y, dirName, second)}\n${page.slice(j)}`;
    const [fb, fe] = ['<!-- facts:begin -->', '<!-- facts:end -->'];
    if (next.includes(fb) && next.includes(fe)) next = `${next.slice(0, next.indexOf(fb) + fb.length)}\n${pairFacts(r, a, x, y, second)}\n${next.slice(next.indexOf(fe))}`;
    writeFileSync(path, next);
    count++;
  }
  return count;
}

/** The compact table at the top of the README (reference results only). */
function readmeBlock(r, a, dirName) {
  const bs = BACKENDS;
  const second = REFERENCES.find((x) => !x.main && existsSync(join(referenceDir(x), 'http.json')));
  const ph = (b, k) => a.http[b]?.phases[k];
  const open = Object.keys(a.http.go?.phases ?? {}).find((k) => k.startsWith('2|') && k.includes('_rate'));
  const eff = (b) => a.ratio(b, '2|calculate_c32', '1|calculate_c32', (x, y) => x / (2 * y));
  const rows = [
    ['Throughput, `GET /api/programs`, 2 vCPUs, req/s', ...bs.map((b) => `${fmt.int(ph(b, '2|programs_c32')?.rps)}${dagger(a, b, '2|programs_c32')}`)],
    ['Throughput, `POST /api/calculate`, 2 vCPUs, req/s', ...bs.map((b) => `${fmt.int(ph(b, '2|calculate_c32')?.rps)}${dagger(a, b, '2|calculate_c32')}`)],
    ...(ph('go', '1|calculate_c32') ? [['Throughput, `POST /api/calculate`, 1 vCPU, req/s', ...bs.map((b) => fmt.int(ph(b, '1|calculate_c32')?.rps))], ['Scaling efficiency, 1 → 2 vCPUs, calculation', ...bs.map((b) => (eff(b) ? eff(b)[0].toFixed(2) : '–'))]] : []),
    ...(ph('go', '2|calculate_c32')?.backendCpuCores ? [['CPU time per calculation, 2 vCPUs, µs (derived)', ...bs.map((b) => { const v = cpuPer(ph(b, '2|calculate_c32')); return ok(v) ? v.toFixed(1) : '–'; })]] : []),
    open ? [`p99 latency at ${phaseLabel(open)[1].replace('fixed ', '')}, ms`, ...bs.map((b) => fmt.ms(ph(b, open)?.latencyMs.p99))] : ['p99 latency, `POST /api/calculate`, 32 connections, ms', ...bs.map((b) => fmt.ms(ph(b, '2|calculate_c32')?.latencyMs.p99))],
    [`Memory idle / under load${a.http.go?.memoryCpus ? `, ${vcpus(a.http.go.memoryCpus)}` : ''}, MiB`, ...bs.map((b) => `${fmt.mib(a.http[b]?.idleMemory)} / ${fmt.mib(a.http[b]?.loadMemory)}`)],
    ...(a.http.go?.byCpus[1] ? [['Cold start to first response, 2 vCPUs / 1 vCPU, ms', ...bs.map((b) => `${fmt.ms(a.http[b]?.coldStart)} / ${fmt.ms(a.http[b]?.byCpus[1]?.coldStart)}`)]] : [['Cold start to first response, ms', ...bs.map((b) => fmt.ms(a.http[b]?.coldStart))]]),
    ['One annuity payment in-process, µs', ...bs.map((b) => fmt.us(a.compute[b]?.workloads.annuity_single.ns))],
    ['Production image, MB', ...bs.map((b) => fmt.mb(r.footprint?.backends[b]?.imageBytes))],
    ['Main code / tests, lines', ...bs.map((b) => `${fmt.int(r.code?.backends[b]?.linesOfCode?.main)} / ${fmt.int(r.code?.backends[b]?.linesOfCode?.tests)}`)],
    ['Direct production dependencies', ...bs.map((b) => `${r.code?.backends[b]?.directDependencies.length ?? '–'}`)],
    ...(r.build ? [['Clean build / test suite, s', ...bs.map((b) => `${fmt.s(r.build.backends[b]?.coldBuildMs?.median)} / ${fmt.s(r.build.backends[b]?.testMs?.median)}`)]] : []),
  ];
  const h = r.env?.host;
  const offers = r.functional ? r.functional.parity.reduce((n, p) => n + p.oracle.offersChecked, 0) : null;
  const anyLimited = bs.some((b) => a.limited(b, '2|programs_c32') || a.limited(b, '2|calculate_c32'));
  return [
    `Reference run (the ${r.env?.mode} protocol, which \`make research MODE=${r.env?.mode}\` runs; ${studyDate(r)}) on ${h ? `${h.cpu}, ${h.osVersion}` : 'the reference host'}, Docker Desktop. Every backend pinned to the same 2 vCPUs (1 vCPU in the rows so marked) with a 1 GiB memory limit; production images, runtime defaults${r.http?.passes ? `; HTTP values are the median of ${r.http.passes.count} independent passes` : ''}.` +
      (offers ? ` All ${words[bs.length] ?? bs.length} backends gave identical answers in the differential test and matched an exact oracle on ${fmt.int(offers)} offers.` : '') +
      (anyLimited ? ` † At least ${LIMIT * 100}% of the load generator's ceiling: a lower bound.` : '') +
      (open && bs.every((b) => (ph(b, open)?.passes?.p99 ?? [ph(b, open)?.latencyMs.p99]).every((x) => x < 2)) ? ` Every p99 at the fixed rate was under 2 ms in every pass; the study does not rank latencies this low ([why](docs/methodology.md#http)).` : '') +
      ` Full tables: [docs/results.md](docs/results.md); raw data: [\`results/reference/${dirName}/\`](results/reference/${dirName}/).` +
      (second ? ` The same protocol on a second machine, ${second.label}: [results](docs/${second.page}), [the two machines compared](docs/platforms.md).` : ''),
    '',
    table(['', ...SERIES.map((x) => x.label)], rows),
    '',
    chartRef('http-throughput', 'docs/images/', 'HTTP throughput per backend at 2 vCPUs and 1 vCPU'),
    '',
    chartRef('compute', 'docs/images/', 'Time per financial operation, log scale'),
  ].join('\n');
}

const studyDate = (r) => r.env?.studyDate ?? r.env?.date.slice(0, 10);

// --- main --------------------------------------------------------------------------

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const target = args.find((x) => !x.startsWith('--')) ?? 'latest';
  // `references`: every published run (the main reference and the second machine).
  const dirs = target === 'references' ? REFERENCES.map(referenceDir) : [resolveResults(target)];
  const runs = dirs.map((dir) => {
    const r = load(dir);
    const a = aggregate(r);
    const { markdown, charts } = render(r, a);
    writeFileSync(join(dir, 'summary.md'), `# Results: ${relative(repo, dir)}\n\nGenerated by \`benchmarks/report.mjs\` from the JSON files in this directory.\n\n${markdown}\n`);
    writeCsv(dir, r);
    mkdirSync(join(dir, 'charts'), { recursive: true });
    for (const [name, make] of Object.entries(charts)) {
      writeFileSync(join(dir, 'charts', `${name}.svg`), make('light'));
      writeFileSync(join(dir, 'charts', `${name}-dark.svg`), make('dark'));
    }
    console.log(`report: ${relative(repo, dir)}/summary.md, csv/, charts/`);
    return { dir, r, a, charts };
  });
  if (args.includes('--publish')) for (const run of runs) publish(run);
}

/** Writes a published run's page in docs/ and its charts; the main reference also the README block and the pairs. */
function publish({ dir, r, a, charts }) {
  const ref = REFERENCES.find((x) => referenceDir(x) === dir);
  if (!ref) throw new Error(`--publish only takes the runs listed in REFERENCES (benchmarks/report.mjs), not ${relative(repo, dir)}`);
  const dirName = ref.dir;
  mkdirSync(join(repo, 'docs', ref.images), { recursive: true });
  for (const [name, make] of Object.entries(charts)) {
    writeFileSync(join(repo, 'docs', ref.images, `${name}.svg`), make('light'));
    writeFileSync(join(repo, 'docs', ref.images, `${name}-dark.svg`), make('dark'));
  }
  const doc = render(r, a, { imagePrefix: `${ref.images}/`, docsPrefix: '' }).markdown;
  const count = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][Object.keys(r.http?.backends ?? {}).length] ?? 'several';
  const date = studyDate(r);
  const prov = r.provenance;
  const provText = prov ? `${prov.measured}${prov.previous ? ` ${prov.previous.items} come from a run on ${prov.previous.date} ${prov.previous.basis}` : ''}` : 'HTTP throughput, latency, CPU time, memory and cold start are the median of the HTTP passes; the in-process arithmetic, footprint, code, build times and functional checks come from one run on the same day with the same implementations and images.';
  const second = REFERENCES.find((x) => !x.main);
  const page = ref.main
    ? [
        `# Benchmark results: ${count} backend stacks (${date})`,
        '',
        '[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Results',
        '',
        `<!-- Generated by benchmarks/report.mjs from results/reference/${dirName}/. Do not edit by hand: run make report-reference. -->`,
        '',
        `Reference run of ${date} on ${ref.label}; raw data in [\`results/reference/${dirName}/\`](../results/reference/${dirName}/). ${provText} How it was measured and what it does not show: [methodology](methodology.md). Any two stacks side by side: [all 28 comparisons](compare/README.md).` +
          (second ? ` The same protocol on a second machine: [${second.label}](${second.page}); [the two machines compared](platforms.md).` : ''),
      ]
    : [
        `# Benchmark results on a second machine: ${ref.label} (${date})`,
        '',
        '[Polyglot Backend Benchmark](../README.md) › [Documentation](README.md) › Results on a second machine',
        '',
        `<!-- Generated by benchmarks/report.mjs from results/reference/${dirName}/. Do not edit by hand: run make report-reference. -->`,
        '',
        `The protocol, Dockerfiles, base images (the same digests) and checks of the [main reference](results.md), run on ${ref.label} (${ref.setting}), with the images built there for its architecture; raw data in [\`results/reference/${dirName}/\`](../results/reference/${dirName}/). ${provText} The values describe this machine only; how they relate to the main reference, and what the comparison does not show: [the two machines compared](platforms.md). How it was measured: [methodology](methodology.md).`,
        // A hand-written summary of the run, kept next to its data (findings.md), comes before the tables.
        ...(existsSync(join(dir, 'findings.md')) ? ['', readFileSync(join(dir, 'findings.md'), 'utf8').trim().replace(/\]\((?!https?:|#)([^)]*)\)/g, (_, link) => `](${link.startsWith('../../../docs/') ? link.slice(14) : `../results/reference/${dirName}/${link}`})`)] : []),
      ];
  writeFileSync(join(repo, 'docs', ref.page), [...page, '', doc, '', '---', '', ref.main ? 'Next: [Comparisons of all 28 pairs](compare/README.md) · [All documents](README.md)' : 'Previous: [The two machines compared](platforms.md) · Next: [Methodology](methodology.md) · [All documents](README.md)', ''].join('\n'));
  if (!ref.main) {
    console.log(`published: docs/${ref.page}, docs/${ref.images}/`);
    return;
  }
  const readmePath = join(repo, 'README.md');
  const readme = readFileSync(readmePath, 'utf8');
  const [begin, end] = ['<!-- results:begin -->', '<!-- results:end -->'];
  if (readme.includes(begin) && readme.includes(end)) {
    const block = `${begin}\n<!-- Generated by benchmarks/report.mjs: run make report-reference. -->\n${readmeBlock(r, a, dirName)}\n${end}`;
    writeFileSync(readmePath, readme.slice(0, readme.indexOf(begin)) + block + readme.slice(readme.indexOf(end) + end.length));
  }
  const secondDir = second && referenceDir(second);
  const secondRun = secondDir && existsSync(join(secondDir, 'http.json')) ? (() => { const r2 = load(secondDir); return { r: r2, a: aggregate(r2), ref: second }; })() : null;
  const pages = publishPairs(r, a, dirName, secondRun);
  console.log(`published: docs/${ref.page}, docs/${ref.images}/, README.md results block, ${pages} head-to-head pages`);
}
