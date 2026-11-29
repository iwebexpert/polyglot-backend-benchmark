// In-process financial calculations, without HTTP. Each backend has a harness with the
// same protocol (backend-*/…/bench*): warm-up by time, calibrated repetitions, several
// samples, a checksum of the results. The checksums are compared with the oracle, so
// every runtime is shown to do the same work with the same results.
import { expectedOffers, formatCents, parseDecimal, policyAnnuity } from '../../tools/oracle.mjs';
import { dockerOk } from '../lib/docker.mjs';
import { annuities, applications, defaultPrograms } from '../lib/inputs.mjs';
import { waitForQuiet } from '../lib/quiet.mjs';
import { buildImage, limits } from './common.mjs';

const cents = (text) => parseDecimal(text).n; // money strings always carry 2 places

export async function runCompute(ctx) {
  const cfg = ctx.config.compute;
  const { cpuset, threads } = ctx.layout.compute;
  const annuityList = annuities(cfg.annuities, cfg.seed);
  const apps = applications(cfg.applications, cfg.seed + 1);
  const input = [
    `config ${cfg.warmupSeconds} ${cfg.samples} ${cfg.minSampleMs} ${threads}`,
    ...annuityList.map((a) => `annuity ${a.principal} ${a.rate} ${a.months}`),
    ...apps.map((a) => `application ${a.price} ${a.downPayment} ${a.termYears} ${a.propertyType} ${a.familyProgram ? 1 : 0}`),
    '',
  ].join('\n');
  const expected = expectedChecksums(annuityList, apps);
  const result = { config: cfg, cpuset, threads, memory: ctx.config.memory, expectedChecksums: expected, backends: {} };

  const images = {};
  for (const b of ctx.config.backends) images[b] = await buildImage(ctx, b, 'bench');

  // Separate processes per run (a fresh JIT each time), round-robin over the backends.
  for (let run = 1; run <= cfg.runs; run++) {
    for (const b of ctx.config.backends) {
      const quiet = await waitForQuiet(ctx, `compute ${b}`);
      const started = Date.now();
      const stdout = await dockerOk(['run', '--rm', '-i', ...limits(ctx, cpuset), images[b]], { input });
      const output = JSON.parse(stdout.trim().split('\n').at(-1));
      for (const w of output.workloads) {
        const want = expected[w.name];
        if (w.checksum !== want) throw new Error(`${b} ${w.name}: checksum ${w.checksum}, oracle ${want}`);
      }
      (result.backends[b] ??= []).push({ ...output, foreignCpuCores: quiet.foreignCpuCores, durationMs: Date.now() - started });
      const med = (w) => w.nsPerOp.slice().sort((x, y) => x - y)[Math.floor(w.nsPerOp.length / 2)];
      ctx.log(`compute ${b} #${run}: ${output.workloads.map((w) => `${w.name} ${(med(w) / 1000).toFixed(2)} µs`).join(', ')}`);
    }
    ctx.save('compute', result);
  }
  return result;
}

function expectedChecksums(annuityList, apps) {
  const annuityChecksum = (list) => {
    let monthly = 0n;
    let over = 0n;
    for (const a of list) {
      const p = policyAnnuity(a.principal, a.rate, a.months);
      monthly += cents(p.monthly);
      over += cents(p.overpayment);
    }
    return `${formatCents(monthly)}|${formatCents(over)}`;
  };
  let monthly = 0n;
  let available = 0;
  let reasons = 0;
  for (const app of apps) {
    for (const o of expectedOffers(app, defaultPrograms)) {
      if (o.payment) {
        monthly += cents(o.payment.monthly);
        available++;
      }
      reasons += o.reasons.length;
    }
  }
  const offers = `${formatCents(monthly)}|${available}|${reasons}`;
  return { annuity_single: annuityChecksum(annuityList.slice(0, 1)), annuity_batch: annuityChecksum(annuityList), offers_batch: offers, offers_parallel: offers };
}
