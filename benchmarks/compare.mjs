// Compares a local run with the published reference run.
//
//   node benchmarks/compare.mjs [results dir | latest]      (make compare RESULTS=...)
//
// Absolute numbers depend on the machine; the ratio to Go within each run is what
// should transfer. Writes <dir>/comparison.md and prints it.
import { writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SERIES } from './lib/charts.mjs';
import { aggregate, load, resolveResults } from './report.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const localDir = resolveResults(process.argv[2] ?? 'latest');
const referenceDir = resolveResults('reference');
const runs = [localDir, referenceDir].map((dir) => {
  const r = load(dir);
  return { dir, r, a: aggregate(r) };
});

// Memory at the CPU limit both runs measured: 1 vCPU when both have it (see docs/methodology.md#memory).
const memCpus = runs.every((x) => x.a.http.go?.byCpus?.[1]) ? 1 : 2;
const METRICS = [
  ['GET /api/programs, 32 connections, 2 vCPUs, req/s', (x, b) => x.a.http[b]?.phases['2|programs_c32']?.rps],
  ['POST /api/calculate, 32 connections, 2 vCPUs, req/s', (x, b) => x.a.http[b]?.phases['2|calculate_c32']?.rps],
  ['POST /api/calculate, 32 connections, 1 vCPU, req/s', (x, b) => x.a.http[b]?.phases['1|calculate_c32']?.rps],
  ['p99, POST /api/calculate, 32 connections, 2 vCPUs, ms', (x, b) => x.a.http[b]?.phases['2|calculate_c32']?.latencyMs.p99],
  [`Idle memory, ${memCpus === 1 ? '1 vCPU' : '2 vCPUs'}, MiB`, (x, b) => x.a.http[b]?.byCpus?.[memCpus]?.idleMemory / 2 ** 20],
  ['Cold start, 2 vCPUs, ms', (x, b) => x.a.http[b]?.byCpus?.[2]?.coldStart],
  ['One annuity payment, µs', (x, b) => x.a.compute[b]?.workloads.annuity_single.ns / 1000],
  ['Offers per application, µs', (x, b) => x.a.compute[b]?.workloads.offers_batch.ns / 1000],
];

const fmt = (v) => (v == null || !Number.isFinite(v) ? '–' : v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(2));
const host = (x) => (x.r.env?.host ? `${x.r.env.host.cpu}, ${x.r.env.docker.cpus} vCPUs in Docker` : relative(repo, x.dir));
const [local, reference] = runs;

const lines = [
  `# Local run compared with the reference`,
  '',
  `- Local: \`${relative(repo, local.dir)}\` (${host(local)}, ${local.r.env?.mode} mode)`,
  `- Reference: \`${relative(repo, reference.dir)}\` (${host(reference)}, ${reference.r.env?.mode} mode)`,
  '',
  'Each cell: local value / reference value, and in brackets the ratio to Go in the same run (local / reference). ' +
    'Absolute values follow the hardware and the mode; the ratios should be close if the method transfers. Quick mode warms JIT runtimes for 1.5 s only, so compare it with a full-mode reference with that in mind.',
  '',
  `| Metric | ${SERIES.map((s) => s.label).join(' | ')} |`,
  `| --- | ${SERIES.map(() => '---:').join(' | ')} |`,
];
for (const [name, get] of METRICS) {
  const cells = SERIES.map((s) => {
    const [lv, rv] = [get(local, s.key), get(reference, s.key)];
    const [lg, rg] = [get(local, 'go'), get(reference, 'go')];
    const ratio = (v, g) => (Number.isFinite(v) && Number.isFinite(g) && g ? (v / g).toFixed(2) : '–');
    return `${fmt(lv)} / ${fmt(rv)} (${ratio(lv, lg)} / ${ratio(rv, rg)})`;
  });
  lines.push(`| ${name} | ${cells.join(' | ')} |`);
}
const text = `${lines.join('\n')}\n`;
writeFileSync(join(local.dir, 'comparison.md'), text);
process.stdout.write(text);
