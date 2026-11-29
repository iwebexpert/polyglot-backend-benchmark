// Shared pieces of the suites: image names, building images, waiting for readiness.
import { docker, dockerOk, ensureNetwork } from '../lib/docker.mjs';

export const BACKENDS = {
  go: { dir: 'backend-go', label: 'Go' },
  nest: { dir: 'backend-nest', label: 'NestJS' },
  dotnet: { dir: 'backend-dotnet', label: '.NET' },
  kotlin: { dir: 'backend-kotlin', label: 'Kotlin' },
  rust: { dir: 'backend-rust', label: 'Rust' },
  java: { dir: 'backend-java', label: 'Java' },
  php: { dir: 'backend-php', label: 'PHP' },
  python: { dir: 'backend-python', label: 'Python' },
};
export const NETWORK = 'mortgage-lab-bench';
export const K6_IMAGE = 'grafana/k6:2.4.0';
export const NGINX_IMAGE = 'nginx:1.30.8-alpine';
export const CLOC_IMAGE = 'mortgage-lab/cloc:local'; // built from benchmarks/images/cloc.Dockerfile

export const prodImage = (backend) => `mortgage-lab/${backend}:local`;
export const benchImage = (backend) => `mortgage-lab/${backend}-bench:local`;

const built = new Set();

/**
 * The production or bench image of a backend. `make images` (a prerequisite of
 * `make benchmark`) builds them; the runner builds only what is missing.
 */
export async function buildImage(ctx, backend, target) {
  const tag = target === 'prod' ? prodImage(backend) : benchImage(backend);
  if (built.has(tag)) return tag;
  if ((await docker(['image', 'inspect', tag])).code === 0) {
    built.add(tag);
    return tag;
  }
  ctx.log(`build ${tag}`);
  await dockerOk(['build', '--quiet', '--target', target, '-t', tag, `${ctx.repo}${BACKENDS[backend].dir}`]);
  built.add(tag);
  return tag;
}

export async function prepareNetwork() {
  await ensureNetwork(NETWORK);
}

export async function pull(image) {
  if ((await docker(['image', 'inspect', image])).code === 0) return;
  // Registries limit anonymous pulls (Docker Hub answers 429): retry a few times before giving up.
  for (let attempt = 1; ; attempt++) {
    const run = await docker(['pull', '--quiet', image]);
    if (run.code === 0) return;
    if (attempt === 5) throw new Error(`docker pull ${image} failed: ${run.stderr.trim()}`);
    console.log(`docker pull ${image} failed (${run.stderr.trim().slice(0, 120)}); retrying in 60 s`);
    await sleep(60_000);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Polls GET <base><path> until it answers 200; returns the elapsed ms from `start`. */
export async function waitReady(base, { path = '/api/programs', start = performance.now(), timeoutMs = 120_000, intervalMs = 10 } = {}) {
  for (;;) {
    try {
      const res = await fetch(base + path, { signal: AbortSignal.timeout(1000) });
      await res.arrayBuffer();
      if (res.status === 200) return performance.now() - start;
    } catch {}
    if (performance.now() - start > timeoutMs) throw new Error(`${base}${path} did not answer within ${timeoutMs} ms`);
    await sleep(intervalMs);
  }
}

/** Standard limits of every measured container: pinned CPUs, memory without swap. */
export function limits(ctx, cpuset) {
  const memory = ctx.config.memory;
  return ['--cpuset-cpus', cpuset, '--memory', memory, '--memory-swap', memory, ...cgroupParent()];
}

/**
 * On Linux, benchmarks/host-monitor.sh puts every measurement container into one cgroup slice, so the
 * host's CPU use outside the benchmark can be told apart (MLB_CGROUP_PARENT; unset elsewhere).
 */
export function cgroupParent() {
  return process.env.MLB_CGROUP_PARENT ? ['--cgroup-parent', process.env.MLB_CGROUP_PARENT] : [];
}
