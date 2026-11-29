// In-process benchmark of the domain calculations, without HTTP.
//
// Reads a workload from stdin and prints one JSON document to stdout. The same
// protocol is implemented for all eight backends; see benchmarks/README.md.
// Parallel runs use worker_threads: each worker is a separate V8 isolate with its
// own copy of the inputs, started once and reused for every sample.
//
//   config <warmupSeconds> <samples> <minSampleMs> <threads>
//   annuity <principal> <annualRatePercent> <months>
//   application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

import { type Decimal } from 'decimal.js';

import { annuityPayment, type Application, calculate, Dec, defaultPrograms, type PropertyType } from '../src/mortgage/index.js';

interface Config {
  warmupMs: number;
  samples: number;
  minSampleMs: number;
  threads: number;
}
interface AnnuityInput {
  principal: Decimal;
  rate: Decimal;
  months: number;
}
type Rep = () => unknown;

let sink: unknown; // keeps results observable, so the JIT cannot drop the work

const programs = defaultPrograms();
const annuityRep = (inputs: AnnuityInput[]) => () => {
  let last: unknown;
  for (const i of inputs) last = annuityPayment(i.principal, i.rate, i.months).monthly;
  return last;
};
const offersRep = (apps: Application[]) => () => {
  let last: unknown;
  for (const app of apps) last = calculate(app, programs).at(-1)?.loanAmount;
  return last;
};

if (isMainThread) await main();
else worker();

async function main() {
  const text = readFileSync(0, 'utf8');
  const { config, annuities, apps } = parse(text);
  const single = annuities.slice(0, 1);
  const results = [
    { ...measure(config, 'annuity_single', 1, annuityRep(single)), checksum: annuityChecksum(single) },
    { ...measure(config, 'annuity_batch', annuities.length, annuityRep(annuities)), checksum: annuityChecksum(annuities) },
    { ...measure(config, 'offers_batch', apps.length, offersRep(apps)), checksum: offersChecksum(apps) },
  ];
  results.push({ ...(await measureParallel(config, 'offers_parallel', apps.length, text)), checksum: results[2].checksum });
  process.stdout.write(
    `${JSON.stringify({
      runtime: `Node.js ${process.version} ${process.platform}/${process.arch}`,
      library: 'decimal.js 10.6.0 (precision 60)',
      cpus: availableParallelism(),
      workloads: results,
      sink: String(sink),
    })}\n`,
  );
}

function measure(cfg: Config, name: string, opsPerRep: number, rep: Rep) {
  for (const start = performance.now(); performance.now() - start < cfg.warmupMs; ) sink = rep();
  const time = (n: number) => {
    const start = performance.now();
    for (let i = 0; i < n; i++) sink = rep();
    return performance.now() - start;
  };
  const reps = calibrate(cfg, time);
  const nsPerOp: number[] = [];
  for (let s = 0; s < cfg.samples; s++) nsPerOp.push((time(reps) * 1e6) / (reps * opsPerRep));
  return { name, threads: 1, opsPerRep, reps, nsPerOp, allocBytesPerOp: null }; // V8 has no per-thread allocation counter
}

/** Every worker runs the same repetitions at once; ns/op is wall-clock time over the operations of all workers. */
async function measureParallel(cfg: Config, name: string, opsPerRep: number, input: string) {
  const workers = Array.from({ length: cfg.threads }, () => new Worker(new URL(import.meta.url), { workerData: input }));
  const next = (w: Worker) => new Promise<number>((resolve) => w.once('message', resolve));
  const run = async (reps: number) => {
    const done = workers.map(next);
    const start = performance.now();
    for (const w of workers) w.postMessage(reps);
    await Promise.all(done);
    return performance.now() - start;
  };
  await Promise.all(workers.map(next)); // each worker has parsed its inputs
  for (const start = performance.now(); performance.now() - start < cfg.warmupMs; ) await run(1);
  let reps = 1;
  while ((await run(reps)) < cfg.minSampleMs) reps *= 2;
  const nsPerOp: number[] = [];
  for (let s = 0; s < cfg.samples; s++) nsPerOp.push(((await run(reps)) * 1e6) / (reps * opsPerRep * cfg.threads));
  await Promise.all(workers.map((w) => w.terminate()));
  return { name, threads: cfg.threads, opsPerRep, reps, nsPerOp, allocBytesPerOp: null };
}

function worker() {
  const { apps } = parse(workerData as string);
  const rep = offersRep(apps);
  parentPort!.on('message', (reps: number) => {
    for (let i = 0; i < reps; i++) sink = rep();
    parentPort!.postMessage(reps);
  });
  parentPort!.postMessage(0);
}

function calibrate(cfg: Config, time: (n: number) => number) {
  let reps = 1;
  while (time(reps) < cfg.minSampleMs) reps *= 2;
  return reps;
}

function annuityChecksum(inputs: AnnuityInput[]) {
  let monthly = new Dec(0);
  let over = new Dec(0);
  for (const i of inputs) {
    const p = annuityPayment(i.principal, i.rate, i.months);
    monthly = monthly.plus(p.monthly);
    over = over.plus(p.overpayment);
  }
  return `${monthly.toFixed(2)}|${over.toFixed(2)}`;
}

function offersChecksum(apps: Application[]) {
  let monthly = new Dec(0);
  let available = 0;
  let reasons = 0;
  for (const app of apps) {
    for (const o of calculate(app, programs)) {
      if (o.payment) {
        monthly = monthly.plus(o.payment.monthly);
        available++;
      }
      reasons += o.reasons.length;
    }
  }
  return `${monthly.toFixed(2)}|${available}|${reasons}`;
}

function parse(text: string) {
  let config: Config | undefined;
  const annuities: AnnuityInput[] = [];
  const apps: Application[] = [];
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f[0] === 'config') {
      config = { warmupMs: Number(f[1]) * 1000, samples: Number(f[2]), minSampleMs: Number(f[3]), threads: Number(f[4]) };
    } else if (f[0] === 'annuity') {
      annuities.push({ principal: new Dec(f[1]), rate: new Dec(f[2]), months: Number(f[3]) });
    } else if (f[0] === 'application') {
      apps.push({
        price: new Dec(f[1]),
        downPayment: new Dec(f[2]),
        termYears: Number(f[3]),
        propertyType: f[4] as PropertyType,
        familyProgram: f[5] === '1',
      });
    }
  }
  if (!config || annuities.length === 0 || apps.length === 0) throw new Error('incomplete input: need config, annuity and application lines');
  return { config, annuities, apps };
}
