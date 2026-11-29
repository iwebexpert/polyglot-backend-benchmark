// Independent passes: their backend orders, and merging them into one result (the median of
// every value, and each pass's value under `passes`). Used by run.mjs and merge-passes.mjs.
import { median } from './stats.mjs';

/**
 * The backend order of each pass: as configured, reversed, rotated by half, that reversed,
 * rotated by a quarter (then again from the start), so every backend runs at several positions.
 */
export function passOrders(order, passes) {
  const rot = (k) => [...order.slice(k), ...order.slice(0, k)];
  const half = rot(Math.ceil(order.length / 2));
  const cycle = [order, [...order].reverse(), half, [...half].reverse(), rot(Math.ceil(order.length / 4))];
  return Array.from({ length: passes }, (_, i) => cycle[i % cycle.length]);
}

/** In-process runs of several passes: every backend keeps the run of each pass, in pass order. */
export function mergeCompute(results, order) {
  const merged = { ...results[0], config: { ...results[0].config, runs: results.length }, backends: {} };
  for (const b of order) merged.backends[b] = results.flatMap((r) => r.backends[b] ?? []);
  return merged;
}

export function mergePasses(results, order, orders) {
  const med = (xs) => (xs.every((x) => x == null) ? null : median(xs.filter((x) => x != null)));
  const mergePhases = (lists) =>
    lists[0].map((first, j) => {
      const all = lists.map((l) => l[j]);
      const pct = Object.fromEntries(Object.keys(first.latencyMs).map((q) => [q, med(all.map((p) => p.latencyMs[q]))]));
      return {
        ...first,
        requests: med(all.map((p) => p.requests)),
        rps: med(all.map((p) => p.rps)),
        latencyMs: pct,
        badResponses: all.reduce((n, p) => n + (p.badResponses ?? 0), 0),
        droppedIterations: all.reduce((n, p) => n + (p.droppedIterations ?? 0), 0),
        backendCpuCores: med(all.map((p) => p.backendCpuCores)),
        backendMemoryMaxBytes: med(all.map((p) => p.backendMemoryMaxBytes)),
        loadgenCpuCores: med(all.map((p) => p.loadgenCpuCores)),
        passes: {
          rps: all.map((p) => p.rps),
          p99: all.map((p) => p.latencyMs.p99),
          max: all.map((p) => p.latencyMs.max),
          backendCpuCores: all.map((p) => p.backendCpuCores),
          backendMemoryMaxBytes: all.map((p) => p.backendMemoryMaxBytes),
          droppedIterations: all.map((p) => p.droppedIterations),
        },
      };
    });
  const merged = { ...results[0], passes: { count: results.length, orders }, backends: {} };
  for (const b of order) {
    const entries = results.map((r) => r.backends[b]);
    merged.backends[b] = {
      coldStarts: entries.flatMap((e) => e.coldStarts),
      sessions: entries[0].sessions.map((s0, i) => {
        const all = entries.map((e) => e.sessions[i]);
        return {
          ...s0,
          quiet: { foreignCpuCores: Math.max(...all.map((s) => s.quiet?.foreignCpuCores ?? 0)), ...(all.some((s) => s.quiet?.busy) && { busy: true }) },
          readyMs: med(all.map((s) => s.readyMs)),
          firstCalculateMs: med(all.map((s) => s.firstCalculateMs)),
          idleMemoryBytes: med(all.map((s) => s.idleMemoryBytes)),
          phases: mergePhases(all.map((s) => s.phases)),
          passes: { readyMs: all.map((s) => s.readyMs), firstCalculateMs: all.map((s) => s.firstCalculateMs), idleMemoryBytes: all.map((s) => s.idleMemoryBytes) },
        };
      }),
    };
  }
  if (results.every((r) => r.baseline)) merged.baseline = { ...results[0].baseline, phases: mergePhases(results.map((r) => r.baseline.phases)) };
  return merged;
}
