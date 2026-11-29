// Guards the measurements against other work on the same Docker engine: before each
// measured block the runner checks how much CPU the containers that are not part of
// the benchmark use, waits a while if they are busy, and records what it saw.
// Processes on the host outside Docker cannot be seen from here.
import { hostname } from 'node:os';

import { cpuCounters } from './docker.mjs';

const OWN = /^mlb-|-bench-run-/; // measured containers and the runner itself

/** CPU (cores) used over half a second by containers that are not part of the benchmark. */
export async function foreignCpu() {
  const self = hostname();
  const before = await cpuCounters();
  const start = Date.now();
  await new Promise((r) => setTimeout(r, 500));
  const after = await cpuCounters();
  const seconds = (Date.now() - start) / 1000;
  const busy = {};
  for (const [name, { id, ns }] of after) {
    if (OWN.test(name) || id.startsWith(self) || !before.has(name)) continue;
    const cores = (ns - before.get(name).ns) / 1e9 / seconds;
    if (cores > 0.05) busy[name] = Math.round(cores * 100) / 100;
  }
  return { total: Object.values(busy).reduce((a, b) => a + b, 0), busy };
}

/** Waits (not counted as measurement time) until other containers are nearly idle. */
export async function waitForQuiet(ctx, label) {
  const { maxCores = 0.5, maxWaitSeconds = 60 } = ctx.config.quiet ?? {};
  const began = Date.now();
  const done = (seen, busy) => {
    ctx.quietMs = (ctx.quietMs ?? 0) + (Date.now() - began);
    return { foreignCpuCores: Math.round(seen.total * 100) / 100, ...(busy && { busy: seen.busy }) };
  };
  let warned = false;
  for (;;) {
    const seen = await foreignCpu();
    if (seen.total < maxCores) return done(seen);
    if (Date.now() - began > maxWaitSeconds * 1000) {
      ctx.log(`WARNING ${label}: other containers use ${seen.total.toFixed(1)} cores; measuring anyway (recorded in the results)`);
      return done(seen, true);
    }
    if (!warned) {
      ctx.log(`waiting for a quiet machine before ${label}: ${Object.entries(seen.busy).map(([n, c]) => `${n} ${c}`).join(', ')}`);
      warned = true;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}
