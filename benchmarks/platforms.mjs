// The two published runs side by side: fills the generated blocks of docs/platforms.md and writes its
// charts (docs/images/platforms-*.svg). Both runs used the same protocol, images and checks; each machine
// is summarised on its own (the median of its five passes, the range of the passes), and only ratios
// cross between them: the two samples are never pooled.
//
//   node benchmarks/platforms.mjs
//
// A block in docs/platforms.md is the text between <!-- gen:NAME --> and <!-- /gen:NAME -->.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { groupedBars, SERIES } from './lib/charts.mjs';
import { median } from './lib/stats.mjs';
import { aggregate, load, REFERENCES } from './report.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const B = SERIES.map((s) => s.key);
const LABEL = Object.fromEntries(SERIES.map((s) => [s.key, s.label]));
const [A, M] = REFERENCES.map((ref) => {
  const dir = join(repo, 'results/reference', ref.dir);
  const r = load(dir);
  const passes = [1, 2, 3, 4, 5].map((i) => join(dir, `http-pass-${i}.json`)).filter(existsSync).map((f) => JSON.parse(readFileSync(f, 'utf8')));
  return { ref, dir, r, a: aggregate(r), passes };
});

// --- helpers -----------------------------------------------------------------------
const ok = (v) => v != null && Number.isFinite(v);
const int = (v) => (ok(v) ? Math.round(v).toLocaleString('en-US') : '–');
const dec = (v, d = 2) => (ok(v) ? v.toFixed(d) : '–');
const pct = (v) => (ok(v) ? `${Math.round(v * 100)}%` : '–');
const signed = (v) => (ok(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%` : '–');
const ms = (v) => (!ok(v) ? '–' : v >= 100 ? int(v) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
const mib = (bytes) => (ok(bytes) ? (bytes / 2 ** 20).toFixed(bytes >= 100 * 2 ** 20 ? 0 : 1) : '–');
const us = (ns) => (!ok(ns) ? '–' : ns >= 10_000 ? (ns / 1000).toFixed(1) : (ns / 1000).toFixed(2));
const range = (xs, f) => `${f(Math.min(...xs))}–${f(Math.max(...xs))}`;
const geo = (xs) => Math.exp(xs.reduce((s, x) => s + Math.log(x), 0) / xs.length);
const table = (header, rows) => [`| ${header.join(' | ')} |`, `| ${header.map((_, i) => (i === 0 ? '---' : '---:')).join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const ph = (P, b, key) => P.a.http[b]?.phases[key];
const rps = (P, b, key) => ph(P, b, key)?.rps;
const passRps = (P, b, key) => ph(P, b, key)?.passes?.rps ?? [rps(P, b, key)];
const cpuPer = (p) => (p?.backendCpuCores ? (p.backendCpuCores * 1e6) / p.rps : null);
const session = (h, b, c) => h.backends[b].sessions.find((s) => s.cpus === c);
const dagger = (P, b, key) => (P.a.limited(b, key) ? ' †' : '');
const name = (P) => P.ref.label;
const SCEN = [
  ['2|programs_c32', '`GET`, 2 vCPUs'],
  ['2|calculate_c32', 'calculation, 2 vCPUs'],
  ['1|programs_c32', '`GET`, 1 vCPU'],
  ['1|calculate_c32', 'calculation, 1 vCPU'],
];

/** Stacks from fastest to slowest, with | between separated neighbours and ≈ where the pass ranges overlap. */
function ranking(P, key) {
  const order = [...B].sort((x, y) => rps(P, y, key) - rps(P, x, key));
  return order.map((b, i) => {
    if (!i) return LABEL[b];
    const p = passRps(P, order[i - 1], key);
    const q = passRps(P, b, key);
    return `${Math.min(...p) <= Math.max(...q) && Math.min(...q) <= Math.max(...p) ? ' ≈ ' : ' > '}${LABEL[b]}`;
  }).join('');
}
function spearman(key) {
  const ra = [...B].sort((x, y) => rps(A, y, key) - rps(A, x, key));
  const rm = [...B].sort((x, y) => rps(M, y, key) - rps(M, x, key));
  const d2 = B.reduce((s, b) => s + (ra.indexOf(b) - rm.indexOf(b)) ** 2, 0);
  return 1 - (6 * d2) / (B.length * (B.length ** 2 - 1));
}

// --- blocks ------------------------------------------------------------------------
const blocks = {};

blocks.setup = () => {
  const row = (label, f) => [label, f(A), f(M)];
  const e = (P) => P.r.env;
  return table(['', name(A), name(M)], [
    row('Processor', (P) => `${e(P).host.cpu}`),
    row('Where Docker ran', (P) => (e(P).docker.operatingSystem === 'Docker Desktop' ? `Docker Desktop (Docker Engine ${e(P).docker.engine}): a Linux VM (kernel ${e(P).docker.kernel}) with ${e(P).docker.cpus} vCPUs and ${(e(P).docker.memoryBytes / 2 ** 30).toFixed(1)} GiB, on ${e(P).host.osVersion}` : `Docker Engine ${e(P).docker.engine} on ${e(P).docker.operatingSystem} (kernel ${e(P).docker.kernel}) in a KVM VM with ${e(P).docker.cpus} vCPUs and ${(e(P).docker.memoryBytes / 2 ** 30).toFixed(1)} GiB`)),
    row('Architecture', (P) => e(P).docker.architecture),
    // The end: recorded in environment.json, or the last sample of the host monitor.
    row('Measurements (UTC)', (P) => `${e(P).date.slice(0, 16).replace('T', ' ')} – ${(e(P).end?.slice(0, 16).replace('T', ' ') ?? P.r.host?.at(-1)?.t.slice(0, 16))}, ${int(P.r.timing.measurementSeconds)} s`),
    row('Passes, sessions', (P) => `${P.r.http.passes.count}, ${P.passes.reduce((n, h) => n + Object.values(h.backends).reduce((k, x) => k + x.sessions.length, 0), 0)}`),
  ]);
};

blocks.validity = () => {
  const v = (P) => {
    let bad = 0, failed = 0, dropped = 0, foreign = 0, flagsSpread = 0, flagsDrift = 0;
    for (const h of P.passes) for (const e of Object.values(h.backends)) for (const s of e.sessions) {
      foreign = Math.max(foreign, s.quiet?.foreignCpuCores ?? 0);
      for (const p of s.phases) { bad += p.badResponses; failed += Math.round(p.failedRate * p.requests); dropped += p.droppedIterations; }
      const w = [4, 5, 6].map((i) => s.phases.find((p) => p.name === `warm_calc_${i}`)?.rps).filter(ok);
      if (w.length === 3) {
        const m = median(w);
        if ((Math.max(...w) - Math.min(...w)) / m > 0.05) flagsSpread++;
        if (Math.abs(s.phases.find((p) => p.name === 'calculate_c32').rps / m - 1) > 0.05) flagsDrift++;
      }
    }
    const host = P.r.host ?? [];
    let run = 0, longest = 0;
    for (const x of host) { run = x.other > 100 ? run + 1 : 0; longest = Math.max(longest, run); }
    const steal = host.filter((x) => ok(x.steal));
    const limited = B.flatMap((b) => ['2|programs_c32', '2|calculate_c32'].filter((k) => P.a.limited(b, k)).map((k) => `${LABEL[b]} ${k.includes('programs') ? '`GET`' : 'calculation'}`));
    return { bad, failed, dropped, foreign, flagsSpread, flagsDrift, other: host.length ? `median ${Math.round(median(host.map((x) => x.other)))}%, highest ${Math.max(...host.map((x) => x.other))}%, longest run above 100%: ${longest}` : '–', steal: steal.length ? `median ${median(steal.map((x) => x.steal)).toFixed(1)}%, highest ${Math.max(...steal.map((x) => x.steal)).toFixed(1)}%` : 'not visible from macOS', limited: limited.join(', ') || 'none' };
  };
  const [va, vm] = [v(A), v(M)];
  return table(['', name(A), name(M)], [
    ['Wrong or failed responses (all phases)', `${va.bad + va.failed}`, `${vm.bad + vm.failed}`],
    ['Dropped requests at the fixed rate', `${va.dropped}`, `${vm.dropped}`],
    ['Other containers before a block, highest', `${va.foreign.toFixed(2)} cores`, `${vm.foreign.toFixed(2)} cores`],
    ['Activity outside the benchmark, 30 s samples (100% = one core)', va.other, vm.other],
    ['CPU steal', va.steal, vm.steal],
    ['Sessions excluded', '0', '0'],
    ['Sessions flagged: spread of windows 4–6 above 5%', `${va.flagsSpread}`, `${vm.flagsSpread}`],
    ['Sessions flagged: drift of the measured phase above ±5%', `${va.flagsDrift}`, `${vm.flagsDrift}`],
    ['Values at the load generator\'s limit (†), 2 vCPUs', va.limited, vm.limited],
  ]);
};

blocks.throughput = () => [2, 1].map((c) => {
  const keys = [`${c}|programs_c32`, `${c}|calculate_c32`];
  return [`**${c === 2 ? '2 vCPUs' : '1 vCPU'}** (req/s, median of five passes, range of the passes):`, '', table(['Stack', `\`GET\`, ${name(A)}`, `\`GET\`, ${name(M)}`, 'AMD / Apple', `Calculation, ${name(A)}`, `Calculation, ${name(M)}`, 'AMD / Apple'], B.map((b) => [LABEL[b], ...keys.flatMap((k) => [
    `${int(rps(A, b, k))}${dagger(A, b, k)} (${range(passRps(A, b, k), int)})`,
    `${int(rps(M, b, k))}${dagger(M, b, k)} (${range(passRps(M, b, k), int)})`,
    dec(rps(M, b, k) / rps(A, b, k)),
  ])]))].join('\n');
}).join('\n\n') + '\n\n' + `Geometric mean of the AMD / Apple ratios over the eight stacks: ${SCEN.map(([k, l]) => `${l} ${dec(geo(B.map((b) => rps(M, b, k) / rps(A, b, k))))}`).join(', ')}. † At least 90% of the load generator's ceiling, or k6 busy on at least 90% of its vCPUs: a lower bound.`;

blocks.ranking = () => table(['Measurement', name(A), name(M), 'Spearman ρ'], SCEN.map(([k, l]) => [l, ranking(A, k), ranking(M, k), dec(spearman(k), 2)])) +
  '\n\n`>`: the pass ranges of the two neighbours do not overlap; `≈`: they overlap, so the measurements do not separate them. ' +
  (() => {
    const spread = SCEN.map(([k]) => Math.max(...B.map((b) => rps(A, b, k))) / Math.min(...B.map((b) => rps(A, b, k))));
    return `Spearman's ρ uses the medians. With eight stacks spread over a factor of ${Math.round(Math.min(...spread))}–${Math.round(Math.max(...spread))} and most neighbours far apart, an unchanged order is the expected outcome unless the machines differ a lot; the ratios below are the more sensitive comparison.`;
  })();

blocks.relative = () => table(['Stack', ...SCEN.map(([, l]) => `${l}, Apple / AMD`)], B.map((b) => [LABEL[b], ...SCEN.map(([k]) => `${dec(rps(A, b, k) / rps(A, 'go', k))} / ${dec(rps(M, b, k) / rps(M, 'go', k))}`)]));

blocks.cost = () => {
  const k6Per = (P, n) => { const p = P.a.baseline[n]; return p ? (p.loadgenCpuCores * 1e6) / p.rps : null; };
  const rows = B.map((b) => {
    const c = (P, k) => cpuPer(ph(P, b, k));
    return [LABEL[b], ...['1|programs_c32', '1|calculate_c32'].flatMap((k) => [dec(c(A, k), 1), dec(c(M, k), 1), dec(c(M, k) / c(A, k))])];
  });
  return table(['Stack', '`GET`, Apple, µs', '`GET`, AMD, µs', 'AMD / Apple', 'Calculation, Apple, µs', 'Calculation, AMD, µs', 'AMD / Apple'], rows) +
    `\n\nBackend CPU time per request at 1 vCPU (backend CPU time divided by the requests served; the backend used 0.95–1.0 core in these phases on both machines). The load generator against nginx, the same k6 image on both machines: ${['programs_c32', 'calculate_c32'].map((n) => `${n.startsWith('programs') ? '`GET`' : 'calculation'} ${dec(k6Per(A, n), 1)} µs of k6 CPU per request on ${name(A)}, ${dec(k6Per(M, n), 1)} µs on ${name(M)} (${dec(k6Per(M, n) / k6Per(A, n))}×)`).join('; ')}.`;
};

blocks.scaling = () => table(['Stack', 'Calculation, Apple', 'Calculation, AMD', '`GET`, Apple', '`GET`, AMD'], B.map((b) => {
  const e = (P, n) => { const x = P.a.ratio(b, `2|${n}`, `1|${n}`, (p, q) => p / (2 * q)); return x ? `${dec(x[0])} (${dec(x[1])}–${dec(x[2])})${n === 'programs_c32' && P.a.limited(b, '2|programs_c32') ? ' †' : ''}` : '–'; };
  return [LABEL[b], e(A, 'calculate_c32'), e(M, 'calculate_c32'), e(A, 'programs_c32'), e(M, 'programs_c32')];
})) + '\n\nThroughput at 2 vCPUs divided by twice the throughput at 1 vCPU, per pass: median (range). 1.00 is linear, 0.50 means the second vCPU added nothing.';

blocks.warmup = () => {
  const curve = (P, b, c) => [1, 2, 3, 4, 5, 6].map((i) => median(P.passes.map((h) => session(h, b, c).phases.find((p) => p.name === `warm_calc_${i}`).rps / session(h, b, c).phases.find((p) => p.name === 'calculate_c32').rps)));
  const drift = (P, b, c) => P.passes.map((h) => { const s = session(h, b, c); return s.phases.find((p) => p.name === 'calculate_c32').rps / median([4, 5, 6].map((i) => s.phases.find((p) => p.name === `warm_calc_${i}`).rps)) - 1; });
  const rows = [];
  for (const b of ['kotlin', 'java', 'dotnet']) for (const c of [2, 1]) for (const P of [A, M]) rows.push([LABEL[b], `${c}`, P === A ? 'Apple' : 'AMD', ...curve(P, b, c).map(pct), drift(P, b, c).map(signed).join(' · ')]);
  const others = B.filter((b) => !['kotlin', 'java', 'dotnet'].includes(b));
  const flat = [A, M].flatMap((P) => others.flatMap((b) => [2, 1].flatMap((c) => curve(P, b, c))));
  return table(['Stack', 'vCPUs', 'Machine', '31–41 s', '41–51 s', '52–62 s', '62–72 s', '73–83 s', '83–93 s', 'Drift, passes 1–5'], rows) +
    `\n\nEach 10 s window as a share of the measured calculation phase, which starts about 140 s after the load began (median of the passes); the drift compares the measured phase with the median of windows 4–6 in each pass. ${others.map((b) => LABEL[b]).join(', ')}: every window between ${pct(Math.min(...flat))} and ${pct(Math.max(...flat))} on both machines.`;
};

blocks.latency = () => [[2, 'calculate_rate2000', '2,000 req/s, 2 vCPUs'], [1, 'calculate_rate1000', '1,000 req/s, 1 vCPU']].map(([c, n, l]) => [`**${l}:**`, '', table(['Stack', 'p99, Apple, ms', 'p99, AMD, ms', 'Backend CPU, Apple, cores', 'Backend CPU, AMD, cores'], B.map((b) => {
  const p = (P) => ph(P, b, `${c}|${n}`);
  return [LABEL[b], `${ms(p(A).latencyMs.p99)} (${range(p(A).passes.p99, ms)})`, `${ms(p(M).latencyMs.p99)} (${range(p(M).passes.p99, ms)})`, dec(p(A).backendCpuCores), dec(p(M).backendCpuCores)];
}))].join('\n')).join('\n\n') + '\n\nMedian of the passes, range of the passes. The rate is the same number of requests per second on both machines, so it loads the slower machine\'s backends more: compare the CPU columns before the latencies.';

blocks.memory = () => {
  const stat = (P, b, k) => median(P.passes.map((h) => session(h, b, 1).idleMemoryStat?.[k]).filter(ok));
  return table(['Stack', 'Idle, Apple', 'Idle, AMD', 'Under load, Apple', 'Under load, AMD', 'AMD idle: anonymous', 'AMD idle: shared memory', 'AMD idle: file cache', 'AMD idle: kernel (slab)'], B.map((b) => {
    const x = (P) => P.a.http[b];
    return [LABEL[b], mib(x(A).idleMemory), mib(x(M).idleMemory), mib(x(A).loadMemory), mib(x(M).loadMemory), mib(stat(M, b, 'anon')), mib(stat(M, b, 'shmem')), mib(stat(M, b, 'active_file') + stat(M, b, 'inactive_file')), mib(stat(M, b, 'slab'))];
  })) + '\n\nMiB at 1 vCPU, median of the passes. The parts come from `memory.stat` of each AMD session (recorded since this run; the main reference did not record them). File cache: `active_file` + `inactive_file`; the metric itself excludes `inactive_file`.';
};

blocks.memorygap = () => table(['Stack', 'Apple, 2 vCPUs', 'Apple, 1 vCPU', 'AMD, 2 vCPUs', 'AMD, 1 vCPU'], B.map((b) => {
  const r = (P, c) => { const s = P.a.http[b].byCpus[c]; return `${mib(s.idleMemory)} (${range(s.idleMemoryPasses, mib)})`; };
  return [LABEL[b], r(A, 2), r(A, 1), r(M, 2), r(M, 1)];
})) + '\n\nIdle memory, MiB, median and range of the passes.';

blocks.coldstart = () => table(['Stack', 'Apple, 2 vCPUs', 'Apple, 1 vCPU', 'AMD, 2 vCPUs', 'AMD, 1 vCPU', 'AMD / Apple, 1 vCPU'], B.map((b) => {
  const c = (P, n) => P.a.http[b].byCpus[n].coldStart;
  return [LABEL[b], ms(c(A, 2)), ms(c(A, 1)), ms(c(M, 2)), ms(c(M, 1)), dec(c(M, 1) / c(A, 1))];
})) + '\n\n`docker run` to the first successful response, ms, median of five starts per CPU limit. It includes Docker creating the container.';

blocks.compute = () => {
  const W = [['annuity_single', 'One payment'], ['annuity_batch', 'Payment batch'], ['offers_batch', 'Offers, 1 thread'], ['offers_parallel', 'Offers, 4 threads']];
  return table(['Stack', ...W.map(([, l]) => `${l}, Apple / AMD, µs`), 'AMD / Apple'], B.map((b) => {
    const w = (P, n) => P.a.compute[b].workloads[n].ns;
    const r = W.map(([n]) => w(M, n) / w(A, n));
    return [LABEL[b], ...W.map(([n]) => `${us(w(A, n))} / ${us(w(M, n))}`), `${dec(Math.min(...r))}–${dec(Math.max(...r))}`];
  })) + '\n\nThe domain code in a loop without HTTP, vCPUs 4–7: microseconds per operation, the median of five runs (one per pass). Every checksum equals the oracle\'s on both machines.';
};

blocks.generator = () => {
  const row = (label, f) => [label, f(A), f(M)];
  const base = (P, n) => P.a.baseline[n];
  const head = (P, n) => P.a.headroomBaseline[n];
  const hr = (P, n) => P.a.headroom.rust?.[n];
  return table(['', name(A), name(M)], [
    row('nginx ceiling, `GET`, 2 vCPUs, k6 on 8 vCPUs', (P) => `${int(base(P, 'programs_c32').rps)} (${range(base(P, 'programs_c32').passes.rps, int)}), k6 ${dec(base(P, 'programs_c32').loadgenCpuCores)} cores`),
    row('nginx ceiling, calculation', (P) => `${int(base(P, 'calculate_c32').rps)} (${range(base(P, 'calculate_c32').passes.rps, int)}), k6 ${dec(base(P, 'calculate_c32').loadgenCpuCores)} cores`),
    row('Rust `GET`, 2 vCPUs: share of the ceiling, k6 CPU', (P) => `${pct(P.a.share('rust', 'programs_c32'))}, ${dec(ph(P, 'rust', '2|programs_c32').loadgenCpuCores)} cores †`),
    row('Rust calculation, 2 vCPUs: share of the ceiling', (P) => pct(P.a.share('rust', 'calculate_c32'))),
    row('Next highest share, 2 vCPUs', (P) => { const xs = B.filter((b) => b !== 'rust').flatMap((b) => ['programs_c32', 'calculate_c32'].map((n) => [b, n, P.a.share(b, n)])).sort((x, y) => y[2] - x[2]); return `${LABEL[xs[0][0]]} ${xs[0][1].startsWith('programs') ? '`GET`' : 'calculation'}, ${pct(xs[0][2])}`; }),
    row('Highest share at 1 vCPU', (P) => { const xs = B.flatMap((b) => ['programs_c32', 'calculate_c32'].map((n) => [b, n, rps(P, b, `1|${n}`) / base(P, n).rps])).sort((x, y) => y[2] - x[2]); return `${LABEL[xs[0][0]]} ${xs[0][1].startsWith('programs') ? '`GET`' : 'calculation'}, ${pct(xs[0][2])}`; }),
    row('Headroom check, k6 on 10 vCPUs: nginx `GET` / calculation', (P) => `${int(head(P, 'programs_c32').rps)} / ${int(head(P, 'calculate_c32').rps)}`),
    row('Headroom check: Rust `GET` / calculation', (P) => `${int(hr(P, 'programs_c32').rps)} / ${int(hr(P, 'calculate_c32').rps)}`),
  ]) + '\n\nMedians of the passes. The headroom check repeats nginx and Rust at 2 vCPUs with k6 on vCPUs 4–13 instead of 4–11.';
};

// --- charts --------------------------------------------------------------------------
const charts = {
  'platforms-throughput': (theme) => groupedBars({
    theme,
    title: 'Calculation throughput on the two machines',
    subtitle: 'POST /api/calculate, 32 connections, req/s, median of five passes per machine. Higher is better.',
    groups: [[A, 2], [M, 2], [A, 1], [M, 1]].map(([P, c]) => ({ label: name(P), sublabel: c === 2 ? '2 vCPUs' : '1 vCPU', values: Object.fromEntries(B.map((b) => [b, rps(P, b, `${c}|calculate_c32`)])) })),
    format: (v) => (v >= 10_000 ? `${(v / 1000).toFixed(1)}k` : int(v)),
    axisFormat: (v) => (v >= 1000 ? `${v / 1000}k` : `${v}`),
  }),
  'platforms-compute': (theme) => groupedBars({
    theme,
    title: 'Financial arithmetic in-process on the two machines',
    subtitle: 'Microseconds per operation, median of five runs per machine, log scale. Lower is better.',
    log: true,
    groups: [['annuity_single', 'One annuity payment'], ['offers_batch', 'Offers, 1 thread']].flatMap(([n, l]) => [A, M].map((P) => ({ label: l, sublabel: name(P), values: Object.fromEntries(B.map((b) => [b, P.a.compute[b].workloads[n].ns / 1000])) }))),
    format: (v) => (v >= 10 ? v.toFixed(1) : v.toFixed(2)),
    axisFormat: (v) => `${v}`,
  }),
};

// --- write ---------------------------------------------------------------------------
const page = join(repo, 'docs/platforms.md');
let text = readFileSync(page, 'utf8');
for (const [key, make] of Object.entries(blocks)) {
  const [open, close] = [`<!-- gen:${key} -->`, `<!-- /gen:${key} -->`];
  const i = text.indexOf(open);
  const j = text.indexOf(close);
  if (i < 0 || j < i) continue;
  text = `${text.slice(0, i + open.length)}\n${make()}\n${text.slice(j)}`;
}
const unknown = [...text.matchAll(/<!-- gen:(\w+) -->/g)].map((m) => m[1]).filter((k) => !blocks[k]);
if (unknown.length) throw new Error(`docs/platforms.md: unknown blocks ${unknown.join(', ')}`);
writeFileSync(page, text);
mkdirSync(join(repo, 'docs/images'), { recursive: true });
for (const [n, make] of Object.entries(charts)) {
  writeFileSync(join(repo, 'docs/images', `${n}.svg`), make('light'));
  writeFileSync(join(repo, 'docs/images', `${n}-dark.svg`), make('dark'));
}
console.log(`docs/platforms.md: ${Object.keys(blocks).filter((k) => text.includes(`<!-- gen:${k} -->`)).length} blocks; docs/images/platforms-*.svg`);
