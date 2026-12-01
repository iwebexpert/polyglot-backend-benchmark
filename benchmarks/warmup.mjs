// Warm-up of the eight stacks and the JVM's memory under load, from the published data only: fills the
// generated blocks of docs/warm-up.md and writes its charts (docs/images/warmup-*.svg). It measures
// nothing; it reads the passes of both reference runs and the JVM diagnostic on the second machine
// (results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/data).
//
//   node benchmarks/warmup.mjs
//
// A block in docs/warm-up.md is the text between <!-- gen:NAME --> and <!-- /gen:NAME -->.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import { lineMultiples, SERIES } from './lib/charts.mjs';
import { median } from './lib/stats.mjs';
import { aggregate, load, REFERENCES } from './report.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const B = SERIES.map((s) => s.key);
const LABEL = Object.fromEntries(SERIES.map((s) => [s.key, s.label]));
const color = (b, theme) => SERIES.find((s) => s.key === b)[theme];
const [A, M] = REFERENCES.map((ref) => {
  const dir = join(repo, 'results/reference', ref.dir);
  const r = load(dir);
  const passes = [1, 2, 3, 4, 5].map((i) => join(dir, `http-pass-${i}.json`)).filter(existsSync).map((f) => JSON.parse(readFileSync(f, 'utf8')));
  return { ref, dir, r, a: aggregate(r), passes };
});
const DIAG = join(M.dir, 'diagnostics/jvm-warmup/data');

// --- helpers -----------------------------------------------------------------------
const ok = (v) => v != null && Number.isFinite(v);
const int = (v) => (ok(v) ? Math.round(v).toLocaleString('en-US') : '–');
const pct = (v, d = 0) => (ok(v) ? `${(v * 100).toFixed(d)}%` : '–');
const mib = (v) => (ok(v) ? (v >= 100 ? v.toFixed(0) : v.toFixed(1)) : '–');
const mib1 = (v) => (ok(v) ? v.toFixed(1) : '–');
const span = (xs, f) => { const lo = Math.min(...xs), hi = Math.max(...xs); return f(lo) === f(hi) ? f(lo) : `${f(lo)}–${f(hi)}`; };
const table = (header, rows) => [`| ${header.join(' | ')} |`, `| ${header.map((_, i) => (i === 0 ? '---' : '---:')).join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const session = (h, b, c) => h.backends[b].sessions.find((s) => s.cpus === c);
const phase = (s, name) => s.phases.find((p) => p.name === name);
const vcpus = (c) => (c === 1 ? '1 vCPU' : `${c} vCPUs`);

// --- main passes: windows as a share of the measured calculation phase ----------------------------
const WINDOWS = [1, 2, 3, 4, 5, 6].map((i) => `warm_calc_${i}`);
/** Start of a phase in seconds after the load began, from the run's configuration. */
function startOf(P, c, name) {
  const cfg = P.r.http.config;
  let t0 = 0;
  for (const p of cfg.sessions.find((x) => x.cpus === c).phases) { if (p.name === name) return t0; t0 += p.duration + cfg.gap; }
  return null;
}
const duration = (P, c, name) => P.r.http.config.sessions.find((x) => x.cpus === c).phases.find((p) => p.name === name).duration;
/** Per window: the median and the range over the passes of window / measured calculation phase. */
function curve(P, b, c) {
  return WINDOWS.map((w) => {
    const xs = P.passes.map((h) => { const s = session(h, b, c); return phase(s, w).rps / phase(s, 'calculate_c32').rps; });
    return { w, t: startOf(P, c, w), med: median(xs), lo: Math.min(...xs), hi: Math.max(...xs) };
  });
}
const windowLabel = (P, c, w) => `${Math.round(startOf(P, c, w))}–${Math.round(startOf(P, c, w) + duration(P, c, w))} s`;
/** The first window whose median reaches 97% of the measured phase (as displayed, in whole per cent). */
function reached(P, b, c) {
  const k = curve(P, b, c).find((x) => Math.round(x.med * 100) >= 97);
  return k ? windowLabel(P, c, k.w) : `not by ${Math.round(startOf(P, c, 'warm_calc_6') + duration(P, c, 'warm_calc_6'))} s`;
}

// --- the JVM diagnostic (AMD) ----------------------------------------------------------------------
const csv = readFileSync(join(DIAG, 'windows.csv'), 'utf8').trim().split('\n');
const head = csv[0].split(',');
const W = csv.slice(1).map((l) => Object.fromEntries(l.split(',').map((v, i) => [head[i], v === '' ? null : Number.isNaN(Number(v)) ? v : Number(v)])));
const analysis = JSON.parse(readFileSync(join(DIAG, 'analysis.json'), 'utf8'));
const JVM = ['java', 'kotlin'];
const PASSES = [1, 2, 3];
const diagSession = (pass, b, c, variant = 'logged') => JSON.parse(readFileSync(join(DIAG, `pass-${pass}`, `${b}-${c}vcpu-${variant}.json`), 'utf8'));
const diagWindows = (pass, b, c, variant = 'logged') => {
  const rows = W.filter((r) => r.pass === pass && r.backend === b && r.cpus === c && r.variant === variant);
  const t0 = rows.find((r) => r.interval === 'warmup').fromS; // the load begins with the mixed warm-up
  return rows.map((r) => ({ ...r, t: r.fromS - t0 }));
};
const firstFull = (pass, b, c) => analysis.sessions.find((s) => s.pass === pass && s.backend === b && s.cpus === c && s.variant === 'logged').fullGcs?.[0];

/** Heap, metaspace and container memory before the load and at the end, from one GC log and its samples. */
function memoryOf(pass, b, c) {
  const s = diagSession(pass, b, c);
  const log = gunzipSync(readFileSync(join(DIAG, `pass-${pass}`, `${b}-${c}vcpu-logged`, 'gc.log.gz'))).toString('utf8').split('\n');
  const K = (v) => Number(v) / 1024;
  const gcs = [];
  let cur = null;
  let max = null;
  for (const line of log) {
    const m = line.match(/^\[([^\]]+)\]/);
    if (!m) continue;
    const mx = line.match(/Heap Max Capacity: (\d+)M/);
    if (mx) max = Number(mx[1]);
    const t = Date.parse(m[1].replace('+0000', 'Z'));
    const start = line.match(/GC\(\d+\) Pause (Young|Full)/);
    if (start && line.includes('gc,start')) { cur = { t, full: start[1] === 'Full' }; gcs.push(cur); continue; }
    if (!cur) continue;
    const young = line.match(/DefNew: \d+K\(\d+K\)->\d+K\((\d+)K\)/);
    if (young) cur.young = K(young[1]);
    const old = line.match(/Tenured: (\d+)K\((\d+)K\)->(\d+)K\((\d+)K\)/);
    if (old) Object.assign(cur, { oldUsedBefore: K(old[1]), oldUsedAfter: K(old[3]), old: K(old[4]) });
    const meta = line.match(/Metaspace: \d+K\(\d+K\)->\d+K\((\d+)K\)/);
    if (meta) cur.meta = K(meta[1]);
  }
  const load = s.k6StartMs;
  const before = gcs.filter((g) => g.t < load && ok(g.young) && ok(g.old)).at(-1);
  const end = gcs.filter((g) => ok(g.young) && ok(g.old)).at(-1);
  const full = gcs.find((g) => g.full && g.t > load);
  const idle = s.samples.filter((x) => x.t < load).at(-1).anon / 2 ** 20;
  const last = s.samples.at(-1).anon / 2 ** 20;
  return {
    max, idle, last, fullCount: gcs.filter((g) => g.full && g.t > load).length,
    heapBefore: before.young + before.old, heapEnd: end.young + end.old, youngEnd: end.young, oldEnd: end.old,
    metaBefore: before.meta, metaEnd: end.meta, oldUsedAtFull: full.oldUsedBefore, oldUsedAfterFull: full.oldUsedAfter,
    restBefore: idle - (before.young + before.old) - before.meta, restEnd: last - (end.young + end.old) - end.meta,
  };
}

// --- blocks ------------------------------------------------------------------------
const blocks = {};

blocks.summary = () => table(
  ['Stack', 'vCPUs', `First window, ${A.ref.label}`, `97% reached, ${A.ref.label}`, `First window, ${M.ref.label}`, `97% reached, ${M.ref.label}`],
  B.flatMap((b) => [2, 1].map((c) => [LABEL[b], `${c}`, pct(curve(A, b, c)[0].med), reached(A, b, c), pct(curve(M, b, c)[0].med), reached(M, b, c)])),
) + `\n\nCalculation throughput of each 10 s window as a share of the measured calculation phase (median of five passes per machine). The first window is ${windowLabel(A, 2, 'warm_calc_1')} after the load began, after ${duration(A, 2, 'warmup')} s of mixed load; "97% reached" names the first window whose median was at 97% or more. The measured phase starts about ${Math.round(startOf(A, 2, 'calculate_c32'))} s after the load began.`;

blocks.jvmstep = () => {
  const groups = [['kotlin', 2], ['kotlin', 1], ['java', 2], ['java', 1]];
  const around = (b, c) => analysis.aroundFirstFullGc.filter((x) => x.backend === b && x.cpus === c);
  const fulls = (b, c) => PASSES.map((p) => firstFull(p, b, c));
  const med = (b, c, k) => median(around(b, c).map((x) => x[k]));
  return table(['', ...groups.map(([b, c]) => `${LABEL[b]}, ${vcpus(c)}`)], [
    ['First full collection under load: after requests', ...groups.map(([b, c]) => span(fulls(b, c).map((f) => f.requests), (v) => int(Math.round(v / 1000) * 1000)))],
    ['… after seconds of load', ...groups.map(([b, c]) => span(fulls(b, c).map((f) => f.atS), (v) => `${Math.round(v)}`))],
    ['Young generation before → after, MiB', ...groups.map(([b, c]) => `${mib(med(b, c, 'youngBefore'))} → ${mib(med(b, c, 'youngAfter'))}`)],
    ['Young collections per second, before → after', ...groups.map(([b, c]) => `${Math.round(med(b, c, 'gcBefore'))} → ${Math.round(med(b, c, 'gcAfter'))}`)],
    ['Share of time in GC pauses, before → after', ...groups.map(([b, c]) => `${pct(med(b, c, 'pauseBefore'), 1)} → ${pct(med(b, c, 'pauseAfter'), 1)}`)],
    ['Throughput, window after / window before', ...groups.map(([b, c]) => med(b, c, 'ratio').toFixed(2))],
  ]) + '\n\nThe 12 logged sessions of the diagnostic (three passes per column; median, or the range of the passes where two values are given). "Before" and "after" are the last whole 10 s window before the first full collection and the first whole window after it.';
};

blocks.memory = () => {
  const rows = Object.fromEntries(JVM.map((b) => [b, PASSES.flatMap((p) => [1, 2].map((c) => memoryOf(p, b, c)))]));
  const col = (f) => JVM.map((b) => f(rows[b], b));
  const r = (k) => (xs) => span(xs.map((x) => x[k]), mib1);
  const main = (P, b, k) => mib(P.a.http[b][k] / 2 ** 20);
  const all = Object.values(rows).flat();
  return table(['', ...JVM.map((b) => LABEL[b])], [
    [`Main passes, 1 vCPU: idle → under load, ${A.ref.label}`, ...col((_, b) => `${main(A, b, 'idleMemory')} → ${main(A, b, 'loadMemory')}`)],
    [`Main passes, 1 vCPU: idle → under load, ${M.ref.label}`, ...col((_, b) => `${main(M, b, 'idleMemory')} → ${main(M, b, 'loadMemory')}`)],
    ['Diagnostic: container memory (anonymous) before the load → at the end', ...col((xs) => `${span(xs.map((x) => x.idle), mib)} → ${span(xs.map((x) => x.last), mib)}`)],
    ['Heap reserved by the JVM (young + old generation) → at the end', ...col((xs) => `${r('heapBefore')(xs)} → ${r('heapEnd')(xs)}`)],
    ['… of it the young generation / the old generation at the end', ...col((xs) => `${r('youngEnd')(xs)} / ${r('oldEnd')(xs)}`)],
    ['Old generation in use at the first full collection → right after it', ...col((xs) => `${r('oldUsedAtFull')(xs)} → ${r('oldUsedAfterFull')(xs)}`)],
    ['Class metadata (metaspace) → at the end', ...col((xs) => `${r('metaBefore')(xs)} → ${r('metaEnd')(xs)}`)],
    ['Rest of the anonymous memory (not broken down by the logs) → at the end', ...col((xs) => `${r('restBefore')(xs)} → ${r('restEnd')(xs)}`)],
    ['Rise of the container memory under load / of it the heap', ...col((xs) => `${span(xs.map((x) => x.last - x.idle), mib)} / ${span(xs.map((x) => x.heapEnd - x.heapBefore), mib)}`)],
  ]) + `\n\nMiB. Main passes: the median of five passes, as in the results. Diagnostic: the 12 logged sessions on the AMD machine (three passes at 1 and 2 vCPUs per stack; the range of the six sessions): the container's anonymous memory from the per-second samples (the last sample before the load and the last of the session), the heap and metaspace sizes the GC log reports at the last collection before the load and at the last one of the session. The JVM logged a maximum heap of ${span(all.map((x) => x.max), (v) => `${v}`)} MiB in every session, and ${all.every((x) => x.fullCount === 1) ? 'every session had one full collection under load' : `the sessions had ${span(all.map((x) => x.fullCount), (v) => `${v}`)} full collections under load`}.`;
};

// --- charts --------------------------------------------------------------------------
const pctTick = (v) => `${Math.round(v * 100)}%`;
function warmupChart(P, theme) {
  const end = startOf(P, 2, 'calculate_c32');
  const panels = B.map((b) => ({
    title: LABEL[b],
    lines: [2, 1].map((c) => ({ color: color(b, theme), dash: c === 1, points: curve(P, b, c).map((x) => [x.t + duration(P, c, x.w) / 2, x.med]) })),
    segments: [{ x1: end, x2: end + duration(P, 2, 'calculate_c32'), y: 1, color: 'muted' }],
  }));
  return lineMultiples({
    theme,
    title: `Warm-up on the ${P.ref.label}: calculation throughput per 10 s window`,
    subtitle: 'Share of the measured calculation phase (100%), median of five passes, by seconds since the load began.',
    columns: 4,
    x: { min: 0, max: Math.ceil((end + duration(P, 2, 'calculate_c32') + 5) / 10) * 10, ticks: [0, 30, 60, 90, 120, 150], format: (v) => `${v} s` },
    rows: [{ y: { min: 0.4, max: 1.1, ticks: [0.4, 0.6, 0.8, 1], format: pctTick }, panels: panels.slice(0, 4) }, { y: { min: 0.4, max: 1.1, ticks: [0.4, 0.6, 0.8, 1], format: pctTick }, panels: panels.slice(4) }],
    legend: [{ kind: 'line', color: 'secondary', label: '2 vCPUs' }, { kind: 'dash', color: 'secondary', label: '1 vCPU' }, { kind: 'bar', color: 'muted', label: 'measured calculation phase (100%)' }],
    note: `The first 30 s are mixed load (GET and calculations), not shown. Tables: docs/warm-up.md and docs/${P.ref.page}.`,
  });
}

function jvmChart(theme) {
  const groups = [['java', 1], ['kotlin', 1], ['java', 2], ['kotlin', 2]];
  const vl = (b, c) => PASSES.map((p) => ({ x: firstFull(p, b, c).atS }));
  const throughput = groups.map(([b, c]) => ({
    title: `${LABEL[b]}, ${vcpus(c)}`,
    vlines: vl(b, c),
    lines: PASSES.map((p) => ({ color: color(b, theme), width: 1.5, points: diagWindows(p, b, c).filter((r) => r.interval.startsWith('warm_calc_')).map((r) => [r.t + r.seconds / 2, r.rpsOfPlateau]) })),
  }));
  const memory = groups.map(([b, c]) => {
    const heapRows = PASSES.map((p) => diagWindows(p, b, c).filter((r) => ok(r.heapCapacityMiB)));
    const heap = heapRows[0].map((r, i) => [median(heapRows.map((rs) => rs[i].t + rs[i].seconds / 2)), median(heapRows.map((rs) => rs[i].heapCapacityMiB))]);
    return {
      title: `${LABEL[b]}, ${vcpus(c)}`,
      vlines: vl(b, c),
      lines: [
        // From 2 s before the load: the start-up of the container before that is not part of this figure.
        ...PASSES.map((p) => { const s = diagSession(p, b, c); return { color: color(b, theme), width: 1.5, points: s.samples.map((x) => [(x.t - s.k6StartMs) / 1000, x.anon / 2 ** 20]).filter(([t]) => t >= -2) }; }),
        { color: color(b, theme), dash: true, points: heap },
      ],
    };
  });
  return lineMultiples({
    theme,
    title: 'The JVM under load: throughput and memory around the first full garbage collection',
    subtitle: `Diagnostic on the ${M.ref.label}: Java and Kotlin, 240 s of warm-up, three passes, by seconds since the load began.`,
    columns: 4,
    x: { min: -10, max: 320, ticks: [0, 60, 120, 180, 240, 300], format: (v) => `${v} s` },
    rows: [
      { heading: 'Calculation throughput per 10 s window, share of the plateau (median of the last three windows)', y: { min: 0.3, max: 1.1, ticks: [0.4, 0.6, 0.8, 1], format: pctTick }, panels: throughput },
      { heading: 'Container memory (anonymous), MiB, sampled every second', y: { min: 0, max: 450, ticks: [0, 100, 200, 300, 400], format: (v) => `${v}` }, panels: memory },
    ],
    legend: [{ kind: 'line', color: 'secondary', label: 'one session per pass' }, { kind: 'dash', color: 'secondary', label: 'heap size: young + old generation' }, { kind: 'vline', color: 'muted', label: 'first full collection under load' }],
    note: 'Logged sessions (GC logs); the control sessions without logs took the step at the same point. Tables: docs/warm-up.md and the diagnostic README.',
  });
}

const charts = {
  'warmup-apple': (theme) => warmupChart(A, theme),
  'warmup-amd': (theme) => warmupChart(M, theme),
  'warmup-jvm': (theme) => jvmChart(theme),
};

// --- write ---------------------------------------------------------------------------
const page = join(repo, 'docs/warm-up.md');
let text = readFileSync(page, 'utf8');
for (const [key, make] of Object.entries(blocks)) {
  const [open, close] = [`<!-- gen:${key} -->`, `<!-- /gen:${key} -->`];
  const i = text.indexOf(open);
  const j = text.indexOf(close);
  if (i < 0 || j < i) throw new Error(`docs/warm-up.md: block ${key} is missing`);
  text = `${text.slice(0, i + open.length)}\n${make()}\n${text.slice(j)}`;
}
const unknown = [...text.matchAll(/<!-- gen:(\w+) -->/g)].map((m) => m[1]).filter((k) => !blocks[k]);
if (unknown.length) throw new Error(`docs/warm-up.md: unknown blocks ${unknown.join(', ')}`);
writeFileSync(page, text);
mkdirSync(join(repo, 'docs/images'), { recursive: true });
for (const [n, make] of Object.entries(charts)) {
  writeFileSync(join(repo, 'docs/images', `${n}.svg`), make('light'));
  writeFileSync(join(repo, 'docs/images', `${n}-dark.svg`), make('dark'));
}
console.log(`docs/warm-up.md: ${Object.keys(blocks).length} blocks; docs/images/warmup-*.svg (${Object.keys(charts).length} charts, light and dark)`);
