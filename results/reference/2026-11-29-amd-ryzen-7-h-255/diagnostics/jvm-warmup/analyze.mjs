// Analysis of the JVM warm-up diagnostic (jvm-warmup.mjs).
//
//   node analyze.mjs <data dir> [<main results dir>...]
//
// Reads every session (pass-<n>/<backend>-<cpus>vcpu-<variant>.json) and, for logged sessions, the JVM logs
// next to it; writes into <data dir>:
//   windows.csv  - one row per session and interval (startup, then the load window of the mixed load, of each
//                  window and of each measured phase): throughput, CPU, threads, GC, safepoints, JIT and
//                  deoptimizations;
//   analysis.json - per session: the curve, the step, and the events around it; per group: medians;
//   summary.md   - the tables used in README.md.
// Every number comes from these files; the interpretation is in README.md.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const dir = process.argv[2];
const mainDirs = process.argv.slice(3);
if (!dir) throw new Error('usage: node analyze.mjs <data dir> [<main results dir>...]');

const med = (xs) => {
  const a = xs.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const iso = (s) => Date.parse(s.replace(/\+0000$/, 'Z'));
const LINE = /^\[([^\]]+)\]\[(\d+)ms\]\[(\w+)\s*\]\[([^\]]+?)\s*\]\s?(.*)$/;

function readLog(file) {
  // The published logs are gzip-compressed (<name>.log.gz); a fresh run leaves them uncompressed.
  const text = existsSync(file) ? readFileSync(file, 'utf8') : existsSync(`${file}.gz`) ? gunzipSync(readFileSync(`${file}.gz`)).toString('utf8') : null;
  if (text == null) return [];
  const out = [];
  for (const line of text.split('\n')) {
    const m = LINE.exec(line);
    if (m) out.push({ t: iso(m[1]), uptime: Number(m[2]), level: m[3], tags: m[4], msg: m[5] });
  }
  return out;
}

/** Events of one logged session, each with a wall-clock time (ms). */
function events(sessionDir) {
  const gc = [];
  const heap = new Map(); // GC id -> { young, tenured } capacities after the collection (KiB)
  for (const e of readLog(join(sessionDir, 'gc.log'))) {
    let m;
    if (e.tags === 'gc' && (m = /GC\((\d+)\) Pause (Young|Full) \(([^)]*)\) (\d+)M->(\d+)M\((\d+)M\) ([\d.]+)ms/.exec(e.msg))) {
      gc.push({ t: e.t, id: Number(m[1]), kind: m[2], cause: m[3], afterMiB: Number(m[5]), heapMiB: Number(m[6]), pauseMs: Number(m[7]) });
    } else if (e.tags === 'gc,heap' && (m = /GC\((\d+)\) DefNew: \d+K\(\d+K\)->\d+K\((\d+)K\)/.exec(e.msg))) {
      heap.set(Number(m[1]), { ...heap.get(Number(m[1])), youngKiB: Number(m[2]) });
    } else if (e.tags === 'gc,heap' && (m = /GC\((\d+)\) Tenured: \d+K\(\d+K\)->(\d+)K\((\d+)K\)/.exec(e.msg))) {
      heap.set(Number(m[1]), { ...heap.get(Number(m[1])), tenuredUsedKiB: Number(m[2]), tenuredKiB: Number(m[3]) });
    }
  }
  for (const g of gc) Object.assign(g, heap.get(g.id));
  const safepoints = [];
  const threads = [];
  for (const e of readLog(join(sessionDir, 'runtime.log'))) {
    let m;
    if (e.tags === 'safepoint' && (m = /Safepoint "([^"]+)".*Reaching safepoint: (\d+) ns, At safepoint: (\d+) ns/.exec(e.msg))) safepoints.push({ t: e.t, op: m[1], reachMs: Number(m[2]) / 1e6, atMs: Number(m[3]) / 1e6 });
    else if (e.tags === 'os,thread' && / started \(/.test(e.msg)) threads.push({ t: e.t });
  }
  const jit = [];
  const deopt = [];
  for (const e of readLog(join(sessionDir, 'jit.log'))) {
    let m;
    if (e.tags === 'jit,compilation' && (m = /^\s*(\d+)\s+([%sbn!]*)\s*(\d)\s+(\S+)\s+\((\d+ bytes|native)\)\s*(.*)$/.exec(e.msg))) {
      const rest = m[6];
      jit.push({ t: e.t, id: Number(m[1]), osr: m[2].includes('%'), tier: Number(m[3]), method: m[4], notEntrant: rest.startsWith('made not entrant'), reason: rest.replace(/^made not entrant:\s*/, '') });
    } else if (e.tags === 'deoptimization' && (m = /level=(\d)\s+(\S+).*?trap_bci=\d+ (\w+) (\w+)/.exec(e.msg))) {
      deopt.push({ t: e.t, level: Number(m[1]), method: m[2], reason: m[3], action: m[4] });
    }
  }
  return { gc, safepoints, threads, jit, deopt };
}

const APP = /^(mortgagelab)\./;
function sessionIntervals(s) {
  // Startup (container start to the first k6 phase), then each phase over its load window only: the
  // 0.5 s gaps between phases carry no load, so rates and shares are per second of load.
  const start = Date.parse(s.startedAt);
  const list = [{ name: 'startup', from: start, to: s.phases[0].fromMs, phase: null }];
  s.phases.forEach((p) => list.push({ name: p.name, from: p.fromMs, to: p.toMs, phase: p }));
  return list;
}

function cpuCores(samples, a, b) {
  const xs = samples.filter((x) => x.t >= a - 1500 && x.t <= b + 1500);
  if (xs.length < 2) return null;
  const at = (t) => {
    const i = xs.findIndex((x) => x.t >= t);
    if (i <= 0) return i === 0 ? xs[0].cpuNs : xs.at(-1).cpuNs;
    const [p, q] = [xs[i - 1], xs[i]];
    return p.cpuNs + ((q.cpuNs - p.cpuNs) * (t - p.t)) / (q.t - p.t);
  };
  return (at(b) - at(a)) / ((b - a) * 1e6);
}

const sessions = [];
for (const passDir of readdirSync(dir).filter((d) => /^pass-\d+$/.test(d)).sort()) {
  for (const f of readdirSync(join(dir, passDir)).filter((f) => f.endsWith('.json')).sort()) {
    const s = JSON.parse(readFileSync(join(dir, passDir, f), 'utf8'));
    s.id = f.replace(/\.json$/, '');
    s.ev = s.variant === 'logged' ? events(join(dir, passDir, s.id)) : null;
    sessions.push(s);
  }
}
if (!sessions.length) throw new Error(`no sessions in ${dir}`);

const rows = [];
for (const s of sessions) {
  const windows = s.phases.filter((p) => p.name.startsWith('warm_calc_'));
  const n = windows.length;
  const plateau = med(windows.slice(-3).map((p) => p.rps));
  s.curve = windows.map((p) => p.rps / plateau);
  // The step: the largest rise from one window to the next once the curve has left the initial ramp
  // (the window before it at 80% or more of the plateau).
  let step = null;
  for (let i = 1; i < n; i++) {
    if (windows[i - 1].rps < 0.8 * plateau) continue;
    const r = windows[i].rps / windows[i - 1].rps;
    if (!step || r > step.ratio) step = { window: i + 1, ratio: r };
  }
  s.step = step ?? { window: null, ratio: 1 };
  s.reach97 = (() => { for (let i = 0; i < n; i++) if (windows.slice(i).every((p) => p.rps >= 0.97 * plateau)) return i + 1; return null; })();
  const calc = s.phases.find((p) => p.name === 'calculate_c32');
  const loadStart = s.phases[0].fromMs;
  const at = (t) => { // which interval a moment falls in, and the requests served up to it
    let reqs = 0;
    for (const [k, p] of s.phases.entries()) {
      const end = s.phases[k + 1]?.fromMs ?? p.toMs;
      if (t < p.fromMs) return { interval: k ? s.phases[k - 1].name : 'startup', requests: reqs };
      if (t < end) return { interval: p.name, requests: reqs + p.requests * Math.min(1, (t - p.fromMs) / (p.toMs - p.fromMs)) };
      reqs += p.requests;
    }
    return { interval: 'after', requests: reqs };
  };
  // Full collections after the load began (the ones during start-up are not about the load).
  s.fullGcs = s.ev ? s.ev.gc.filter((g) => g.kind === 'Full' && g.t >= loadStart).map((g) => ({ atS: (g.t - loadStart) / 1000, cause: g.cause, heapMiB: g.heapMiB, youngMiB: g.youngKiB / 1024, pauseMs: g.pauseMs, ...at(g.t) })) : null;
  // The largest rise of the container's memory over three seconds after the load began (both variants).
  const mem = s.samples.filter((x) => x.t >= loadStart).map((x) => ({ t: x.t, v: x.usage - (x.inactiveFile ?? 0) }));
  let jump = null;
  for (let i = 0; i < mem.length; i++) { const j = mem.findIndex((y) => y.t >= mem[i].t + 3000); if (j < 0) break; const d = mem[j].v - mem[i].v; if (!jump || d > jump.mib * 2 ** 20) jump = { atS: (mem[i].t - loadStart) / 1000, mib: d / 2 ** 20, ...at(mem[i].t) }; }
  s.memoryJump = jump;
  s.plateau = plateau;
  s.drift = calc.rps / plateau - 1;
  s.intervals = sessionIntervals(s).map((iv) => {
    const inside = (x) => x.t >= iv.from && x.t < iv.to;
    const ms = iv.to - iv.from;
    const row = {
      pass: s.pass, backend: s.backend, cpus: s.cpus, variant: s.variant, interval: iv.name,
      fromS: (iv.from - Date.parse(s.startedAt)) / 1000, seconds: ms / 1000,
      rps: iv.phase?.rps ?? null, rpsOfPlateau: iv.phase && iv.name.startsWith('warm_calc_') ? iv.phase.rps / plateau : null,
      p99Ms: iv.phase?.latencyMs?.p99 ?? null, cpuCores: cpuCores(s.samples, iv.from, iv.to),
      pidsMax: Math.max(...s.samples.filter(inside).map((x) => x.pids ?? 0), 0) || null,
    };
    if (s.ev) {
      const gcs = s.ev.gc.filter(inside);
      const last = [...s.ev.gc].reverse().find((g) => g.t < iv.to && g.youngKiB);
      const comps = s.ev.jit.filter((j) => inside(j) && !j.notEntrant);
      Object.assign(row, {
        gcYoung: gcs.filter((g) => g.kind === 'Young').length,
        gcFull: gcs.filter((g) => g.kind === 'Full').length,
        gcPauseMs: sum(gcs.map((g) => g.pauseMs)),
        gcPauseFraction: sum(gcs.map((g) => g.pauseMs)) / ms,
        youngCapacityMiB: last ? last.youngKiB / 1024 : null,
        tenuredCapacityMiB: last?.tenuredKiB ? last.tenuredKiB / 1024 : null,
        heapCapacityMiB: last?.heapMiB ?? null,
        safepoints: s.ev.safepoints.filter(inside).length,
        // "At safepoint": every Java thread stopped; "reaching": the time until the last one stopped.
        safepointAtMs: sum(s.ev.safepoints.filter(inside).map((x) => x.atMs)),
        safepointReachMs: sum(s.ev.safepoints.filter(inside).map((x) => x.reachMs)),
        stoppedFraction: sum(s.ev.safepoints.filter(inside).map((x) => x.atMs)) / ms,
        nonGcSafepoints: s.ev.safepoints.filter((x) => inside(x) && !/Collect/.test(x.op)).length,
        compilesC1: comps.filter((j) => j.tier >= 1 && j.tier <= 3).length,
        compilesC2: comps.filter((j) => j.tier === 4).length,
        compilesC2App: comps.filter((j) => j.tier === 4 && APP.test(j.method)).length,
        osr: comps.filter((j) => j.osr).length,
        madeNotEntrant: s.ev.jit.filter((j) => inside(j) && j.notEntrant && !/not used/.test(j.reason)).length,
        deopts: s.ev.deopt.filter(inside).length,
        threadsStarted: s.ev.threads.filter(inside).length,
      });
    }
    return row;
  });
  rows.push(...s.intervals);
}

// windows.csv
const cols = Object.keys(rows.find((r) => r.gcYoung != null) ?? rows[0]);
const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => (r[c] == null ? '' : typeof r[c] === 'number' ? +r[c].toFixed(4) : r[c])).join(','))].join('\n');
writeFileSync(join(dir, 'windows.csv'), `${csv}\n`);

// Groups: backend × vCPUs × variant, medians over the passes.
const groups = {};
for (const s of sessions) (groups[`${s.backend}-${s.cpus}-${s.variant}`] ??= []).push(s);
const phaseOf = (s, name) => s.phases.find((p) => p.name === name);
const pct = (x, d = 0) => (x == null ? '–' : `${(x * 100).toFixed(d)}%`);
const f = (x, d = 0) => (x == null ? '–' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const md = [];
const label = { kotlin: 'Kotlin', java: 'Java' };
const keys = ['kotlin-2', 'kotlin-1', 'java-2', 'java-1'].filter((k) => groups[`${k}-logged`] || groups[`${k}-control`]);

md.push('## Cost of the logs (median of the passes; logged / control)', '');
md.push('| Backend | vCPUs | Last three windows, req/s | Measured calculation, req/s | `GET`, req/s | p99 at the fixed rate, ms | Cold start, ms |');
md.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const k of keys) {
  const [b, c] = k.split('-');
  const g = (v, fn) => med((groups[`${k}-${v}`] ?? []).map(fn));
  const cell = (fn, d = 0) => { const l = g('logged', fn), r = g('control', fn); return `${f(l, d)} / ${f(r, d)} (${l != null && r != null ? `${l >= r ? '+' : '−'}${Math.abs((l / r - 1) * 100).toFixed(1)}%` : '–'})`; };
  const rate = c === '2' ? 'calculate_rate2000' : 'calculate_rate1000';
  md.push(`| ${label[b]} | ${c} | ${cell((s) => s.plateau)} | ${cell((s) => phaseOf(s, 'calculate_c32').rps)} | ${cell((s) => phaseOf(s, 'programs_c32').rps)} | ${cell((s) => phaseOf(s, rate).latencyMs.p99, 2)} | ${cell((s) => s.readyMs)} |`);
}

md.push('', '## Warm-up curves (each window as a share of the median of the last three windows; median of the passes)', '');
const n = Math.max(...sessions.map((s) => s.curve.length));
const tStart = (s, i) => (s.phases.find((p) => p.name === `warm_calc_${i + 1}`).fromMs - s.phases[0].fromMs) / 1000;
md.push(`| Backend | vCPUs | Variant | ${Array.from({ length: n }, (_, i) => `${Math.round(tStart(sessions[0], i))} s`).join(' | ')} | Measured calculation |`);
md.push(`| --- | ---: | --- | ${Array.from({ length: n + 1 }, () => '---:').join(' | ')} |`);
for (const k of keys) for (const v of ['control', 'logged']) {
  const ss = groups[`${k}-${v}`];
  if (!ss) continue;
  const [b, c] = k.split('-');
  md.push(`| ${label[b]} | ${c} | ${v} | ${Array.from({ length: n }, (_, i) => pct(med(ss.map((s) => s.curve[i])))).join(' | ')} | ${pct(med(ss.map((s) => 1 + s.drift)))} |`);
}

md.push('', '## The step in each session', '');
md.push('Largest rise between two consecutive windows after the initial ramp (the earlier window at 80% or more of the last three); the window from which every window stays at 97% or more of the last three; the drift of the measured calculation against the last three windows.', '');
md.push('| Pass | Backend | vCPUs | Variant | Largest rise | Into window (start) | Stays ≥ 97% from window | Drift of the measured phase |');
md.push('| ---: | --- | ---: | --- | ---: | ---: | ---: | ---: |');
for (const s of [...sessions].sort((a, b) => a.backend.localeCompare(b.backend) || b.cpus - a.cpus || a.variant.localeCompare(b.variant) || a.pass - b.pass)) {
  md.push(`| ${s.pass} | ${label[s.backend]} | ${s.cpus} | ${s.variant} | ${s.step.window ? `+${((s.step.ratio - 1) * 100).toFixed(1)}%` : '–'} | ${s.step.window ? `${s.step.window} (${Math.round(tStart(s, s.step.window - 1))} s)` : '–'} | ${s.reach97 ?? '–'} | ${s.drift >= 0 ? '+' : '−'}${Math.abs(s.drift * 100).toFixed(1)}% |`);
}

// Events per window for the logged sessions (median of the passes).
const ev = (r) => r.gcYoung != null;
md.push('', '## JVM events per interval, logged sessions (median of the passes)', '');
md.push('Young collections per second, share of the interval spent in GC pauses, young generation capacity after the last collection, full collections, C2 and C1 compilations, deoptimization traps, methods made not entrant (other than "not used"), threads (pids), CPU.', '');
for (const k of keys) {
  const ss = groups[`${k}-logged`];
  if (!ss) continue;
  const [b, c] = k.split('-');
  md.push(`### ${label[b]}, ${c} vCPU${c === '1' ? '' : 's'}`, '');
  md.push('| Interval | From, s | req/s | Of plateau | Young GC/s | GC pause share | Young gen, MiB | Heap, MiB | Full GC | C2 | C1 | Deopt traps | Not entrant | Threads | CPU, cores |');
  md.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const name of ss[0].intervals.map((r) => r.interval)) {
    const rs = ss.map((s) => s.intervals.find((r) => r.interval === name)).filter(ev);
    const m = (fn) => med(rs.map(fn));
    md.push(`| ${name} | ${f(m((r) => r.fromS), 0)} | ${f(m((r) => r.rps))} | ${pct(m((r) => r.rpsOfPlateau))} | ${f(m((r) => r.gcYoung / r.seconds), 0)} | ${pct(m((r) => r.gcPauseFraction), 1)} | ${f(m((r) => r.youngCapacityMiB), 1)} | ${f(m((r) => r.heapCapacityMiB))} | ${f(m((r) => r.gcFull))} | ${f(m((r) => r.compilesC2))} | ${f(m((r) => r.compilesC1))} | ${f(m((r) => r.deopts))} | ${f(m((r) => r.madeNotEntrant))} | ${f(m((r) => r.pidsMax))} | ${f(m((r) => r.cpuCores), 2)} |`);
  }
  md.push('');
}

md.push('## Full collections during the load, and the largest rise of memory', '');
md.push('Full collections after the load began (logged sessions), with the requests the backend had served by then (from the k6 counts), and the largest rise of the container\'s memory within three seconds (every session, from the Docker API, so also the control runs).', '');
md.push('| Pass | Backend | vCPUs | Variant | Full collections: time after load start, cause, heap and young generation after | Requests before the first | Largest memory rise: time, size, interval | Requests before it | Step into window |');
md.push('| ---: | --- | ---: | --- | --- | ---: | --- | ---: | ---: |');
for (const s of [...sessions].sort((a, b) => a.backend.localeCompare(b.backend) || b.cpus - a.cpus || a.variant.localeCompare(b.variant) || a.pass - b.pass)) {
  const fg = s.fullGcs ? (s.fullGcs.length ? s.fullGcs.map((g) => `${f(g.atS, 1)} s, ${g.cause}, ${g.heapMiB} MiB, young ${f(g.youngMiB, 1)} MiB (${g.interval})`).join('; ') : 'none') : 'not logged';
  const j = s.memoryJump;
  md.push(`| ${s.pass} | ${label[s.backend]} | ${s.cpus} | ${s.variant} | ${fg} | ${s.fullGcs?.length ? f(s.fullGcs[0].requests) : '–'} | ${j ? `${f(j.atS, 0)} s, +${f(j.mib, 0)} MiB, ${j.interval}` : '–'} | ${j ? f(j.requests) : '–'} | ${s.step.window ?? '–'} |`);
}
md.push('');

// Around the first full collection of each logged session: the window before it and the window after it.
md.push('## Before and after the first full collection (logged sessions)', '');
md.push('The last whole window before the first full collection after the load began and the first whole window after it. Expected from GC pauses alone: (1 − pause share after) / (1 − pause share before); share of the gain: (expected − 1) / (ratio − 1). Rates and shares are per second of load (the 0.5 s gaps between phases are left out).', '');
md.push('| Pass | Backend | vCPUs | Windows | req/s before → after | Ratio | Expected from GC pauses | Share of the gain | Young GC/s | GC pause share | Young gen, MiB | C2 compilations | Deopt traps | Threads |');
md.push('| ---: | --- | ---: | --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- | --- |');
const aroundRows = [];
for (const s of sessions.filter((x) => x.fullGcs?.length)) {
  const t = s.phases[0].fromMs + s.fullGcs[0].atS * 1000;
  const wins = s.intervals.filter((r) => r.interval.startsWith('warm_calc_') || r.interval === 'calculate_c32');
  const start = (r) => Date.parse(s.startedAt) + r.fromS * 1000;
  const before = [...wins].reverse().find((r) => start(r) + r.seconds * 1000 <= t);
  const after = wins.find((r) => start(r) >= t);
  if (!before || !after) continue;
  const row = { pass: s.pass, backend: s.backend, cpus: s.cpus, before: before.interval, after: after.interval, rpsBefore: before.rps, rpsAfter: after.rps, ratio: after.rps / before.rps, expected: (1 - after.gcPauseFraction) / (1 - before.gcPauseFraction), gcBefore: before.gcYoung / before.seconds, gcAfter: after.gcYoung / after.seconds, pauseBefore: before.gcPauseFraction, pauseAfter: after.gcPauseFraction, youngBefore: before.youngCapacityMiB, youngAfter: after.youngCapacityMiB, c2Before: before.compilesC2, c2After: after.compilesC2, deoptBefore: before.deopts, deoptAfter: after.deopts, threadsBefore: before.pidsMax, threadsAfter: after.pidsMax };
  aroundRows.push(row);
  row.share = (row.expected - 1) / (row.ratio - 1);
  md.push(`| ${row.pass} | ${label[row.backend]} | ${row.cpus} | ${row.before} → ${row.after} | ${f(row.rpsBefore)} → ${f(row.rpsAfter)} | ${row.ratio.toFixed(3)} | ${row.expected.toFixed(3)} | ${pct(row.share)} | ${f(row.gcBefore)} → ${f(row.gcAfter)} | ${pct(row.pauseBefore, 1)} → ${pct(row.pauseAfter, 1)} | ${f(row.youngBefore, 1)} → ${f(row.youngAfter, 1)} | ${row.c2Before} → ${row.c2After} | ${row.deoptBefore} → ${row.deoptAfter} | ${row.threadsBefore} → ${row.threadsAfter} |`);
}
md.push('');

// Does the change of GC pause time account for the step? For each logged session: observed throughput ratio
// across the step (window before → window after) against the ratio expected if only the time in GC pauses
// changed: (1 − pause share after) / (1 − pause share before).
md.push('## The step against GC pause time and JIT activity (logged sessions)', '');
md.push('Observed: req/s in the window after the largest rise divided by req/s in the window before it. Expected from GC pauses alone: (1 − pause share after) / (1 − pause share before); the same with the time all Java threads were stopped at safepoints (GC and other VM operations). Also: what happened in the window before the rise and in the rise window.', '');
md.push('| Pass | Backend | vCPUs | Rise into window | Observed | Expected from GC pauses | Expected from all stopped time | Young gen before → after, MiB | Young GC/s before → after | Full GC in the two windows | C2 compilations before / during | Deopt traps before / during |');
md.push('| ---: | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | ---: | --- | --- |');
const stepRows = [];
for (const s of sessions.filter((x) => x.ev && x.step.window)) {
  const w = s.step.window;
  const before = s.intervals.find((r) => r.interval === `warm_calc_${w - 1}`);
  const after = s.intervals.find((r) => r.interval === `warm_calc_${w}`);
  const expected = (1 - after.gcPauseFraction) / (1 - before.gcPauseFraction);
  const expectedStopped = (1 - after.stoppedFraction) / (1 - before.stoppedFraction);
  const row = { pass: s.pass, backend: s.backend, cpus: s.cpus, window: w, observed: s.step.ratio, expected, expectedStopped, youngBefore: before.youngCapacityMiB, youngAfter: after.youngCapacityMiB, gcRateBefore: before.gcYoung / before.seconds, gcRateAfter: after.gcYoung / after.seconds, full: before.gcFull + after.gcFull, c2Before: before.compilesC2, c2During: after.compilesC2, deoptBefore: before.deopts, deoptDuring: after.deopts };
  stepRows.push(row);
  md.push(`| ${s.pass} | ${label[s.backend]} | ${s.cpus} | ${w} | ${row.observed.toFixed(3)} | ${row.expected.toFixed(3)} | ${row.expectedStopped.toFixed(3)} | ${f(row.youngBefore, 1)} → ${f(row.youngAfter, 1)} | ${f(row.gcRateBefore)} → ${f(row.gcRateAfter)} | ${row.full} | ${row.c2Before} / ${row.c2During} | ${row.deoptBefore} / ${row.deoptDuring} |`);
}

// The main passes of each given run: in which window the step fell, and in which interval the container's
// memory rose most (the per-phase maximum of the one-second samples), Java and Kotlin, every pass.
const mainRows = [];
for (const mainDir of mainDirs.filter((d) => existsSync(join(d, 'http-pass-1.json')))) {
  const env = JSON.parse(readFileSync(join(mainDir, 'environment.json'), 'utf8'));
  const machine = env.host?.cpu?.replace(/ w\/.*$/, '') ?? mainDir;
  const main = [1, 2, 3, 4, 5].map((k) => join(mainDir, `http-pass-${k}.json`)).filter(existsSync).map((p) => JSON.parse(readFileSync(p, 'utf8')));
  md.push('', `## Main passes on ${machine}: the step and the largest rise of memory`, '');
  md.push('Per pass: each warm-up window as a share of the measured calculation, the step (largest rise after the initial ramp, as above), and the interval in which the highest memory sample rose most over the previous interval. `rate`, `GET`, `calc`: the measured phases.', '');
  md.push('| Backend | vCPUs | Pass | Windows 1–6 | Step into | Largest rise of memory | Measured calculation, req/s |');
  md.push('| --- | ---: | ---: | --- | ---: | --- | ---: |');
  for (const b of ['kotlin', 'java']) for (const c of [2, 1]) main.forEach((h, k) => {
    const s = h.backends[b].sessions.find((x) => x.cpus === c);
    const ws = [1, 2, 3, 4, 5, 6].map((n) => s.phases.find((p) => p.name === `warm_calc_${n}`));
    const calc = s.phases.find((p) => p.name === 'calculate_c32');
    const seq = [...ws, ...['calculate_rate', 'programs_c32', 'calculate_c32'].map((n) => s.phases.find((p) => p.name.startsWith(n)))];
    const names = ['1', '2', '3', '4', '5', '6', 'rate', 'GET', 'calc'];
    let step = null;
    for (let q = 1; q < 6; q++) { if (ws[q - 1].rps < 0.8 * calc.rps) continue; const r = ws[q].rps / ws[q - 1].rps; if (!step || r > step.r) step = { w: q + 1, r }; }
    let rise = null;
    for (let q = 1; q < seq.length; q++) { const d = seq[q].backendMemoryMaxBytes - seq[q - 1].backendMemoryMaxBytes; if (!rise || d > rise.d) rise = { at: names[q], d }; }
    mainRows.push({ machine, backend: b, cpus: c, pass: k + 1, step: step?.w ?? null, stepRatio: step?.r ?? null, riseAt: rise.at, riseMiB: rise.d / 2 ** 20 });
    md.push(`| ${label[b]} | ${c} | ${k + 1} | ${ws.map((p) => pct(p.rps / calc.rps)).join(' ')} | ${step ? `${step.w} (+${((step.r - 1) * 100).toFixed(0)}%)` : '–'} | ${rise.at} (+${f(rise.d / 2 ** 20)} MiB) | ${f(calc.rps)} |`);
  });
}

writeFileSync(join(dir, 'summary.md'), `# JVM warm-up diagnostic: tables\n\nGenerated by \`analyze.mjs\` from the session files and logs in this directory.\n\n${md.join('\n')}\n`);
writeFileSync(join(dir, 'analysis.json'), `${JSON.stringify({ sessions: sessions.map((s) => ({ pass: s.pass, backend: s.backend, cpus: s.cpus, variant: s.variant, plateau: s.plateau, curve: s.curve, step: s.step, reach97: s.reach97, drift: s.drift, fullGcs: s.fullGcs, memoryJump: s.memoryJump })), steps: stepRows, aroundFirstFullGc: aroundRows, mainPasses: mainRows }, null, 2)}\n`);
console.log(`analysed ${sessions.length} sessions: windows.csv, analysis.json, summary.md in ${dir}`);
