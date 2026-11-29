// Thin helpers around the Docker CLI and the Engine API (through the socket).
import { spawn } from 'node:child_process';
import http from 'node:http';

const SOCKET = '/var/run/docker.sock';

/** Runs `docker <args>`; resolves with { code, stdout, stderr }. */
export function docker(args, { input, timeoutMs = 30 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(input ?? '');
  });
}

/** Like docker(), but throws on a non-zero exit code and returns stdout. */
export async function dockerOk(args, options) {
  const result = await docker(args, options);
  if (result.code !== 0) {
    throw new Error(`docker ${args.slice(0, 3).join(' ')} … failed (${result.code}): ${result.stderr.trim().slice(-2000)}`);
  }
  return result.stdout;
}

/** GET a path of the Docker Engine API and parse the JSON answer. */
export function api(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ socketPath: SOCKET, path }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => (res.statusCode < 300 ? resolve(JSON.parse(body)) : reject(new Error(`${path}: ${res.statusCode} ${body}`))));
    });
    req.on('error', reject);
  });
}

/**
 * Streams resource samples of a container (one per second, from the Engine API):
 * { t (ms epoch), cpuNs (cumulative CPU time), memoryBytes }. Memory is the cgroup
 * usage without the inactive page cache, as `docker stats` shows it.
 */
export function statsStream(container) {
  const samples = [];
  let req;
  let stopped = false;
  const open = (attempt = 0) => {
    if (stopped) return;
    req = http.get({ socketPath: SOCKET, path: `/containers/${container}/stats?stream=true` }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        if (attempt < 50) setTimeout(() => open(attempt + 1), 100); // the container may not exist yet
        return;
      }
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.trim()) addSample(JSON.parse(line));
        }
      });
    });
    req.on('error', () => {});
  };
  const addSample = (s) => {
    const t = Date.parse(s.read);
    if (!Number.isFinite(t) || !s.memory_stats?.usage) return;
    samples.push({ t, cpuNs: s.cpu_stats.cpu_usage.total_usage, memoryBytes: s.memory_stats.usage - (s.memory_stats.stats?.inactive_file ?? 0) });
  };
  open();
  return {
    samples,
    /** Average CPU use in cores between two moments (ms epoch), interpolating the cumulative counter. */
    cpuBetween(a, b) {
      if (samples.length < 2) return null;
      // Only the part of the window the samples cover (the stream ends with the container).
      a = Math.max(a, samples[0].t);
      b = Math.min(b, samples.at(-1).t);
      if (b - a < 300) return null;
      const at = (t) => {
        const i = samples.findIndex((x) => x.t >= t);
        if (i <= 0) return i === 0 ? samples[0].cpuNs : null;
        const [p, q] = [samples[i - 1], samples[i]];
        return p.cpuNs + ((q.cpuNs - p.cpuNs) * (t - p.t)) / (q.t - p.t);
      };
      const [ua, ub] = [at(a), at(b)];
      return ua == null || ub == null || b <= a ? null : (ub - ua) / ((b - a) * 1e6);
    },
    /** Highest memory sample between two moments (and the samples that bracket them). */
    maxMemoryBetween(a, b) {
      const xs = samples.filter((x) => x.t >= a - 1000 && x.t <= b + 1000).map((x) => x.memoryBytes);
      return xs.length ? Math.max(...xs) : null;
    },
    /** Waits for the first sample taken after `t`. */
    async sampleAfter(t, timeoutMs = 3000) {
      for (const end = Date.now() + timeoutMs; Date.now() < end; ) {
        const x = samples.find((s) => s.t > t);
        if (x) return x;
        await new Promise((r) => setTimeout(r, 50));
      }
      return samples.at(-1) ?? null;
    },
    stop() {
      stopped = true;
      req?.destroy();
    },
  };
}

/** One-shot cumulative CPU time of every running container: Map<name, ns>. */
export async function cpuCounters() {
  const list = await api('/containers/json');
  const entries = await Promise.all(
    list.map(async (c) => {
      const s = await api(`/containers/${c.Id}/stats?stream=false&one-shot=true`).catch(() => null);
      return [c.Names[0].replace(/^\//, ''), { id: c.Id, ns: s?.cpu_stats?.cpu_usage?.total_usage ?? 0 }];
    }),
  );
  return new Map(entries);
}

export async function removeContainer(name) {
  await docker(['rm', '-f', name]);
}

export async function ensureNetwork(name) {
  const { code } = await docker(['network', 'inspect', name]);
  if (code !== 0) await dockerOk(['network', 'create', name]);
}

export async function imageSize(image) {
  return Number((await dockerOk(['image', 'inspect', '--format', '{{.Size}}', image])).trim());
}

/** Sums the sizes of the regular files under a path of an image (read from a `docker cp` tar stream). */
export async function pathSize(image, path) {
  const name = `mlb-size-${process.pid}-${Date.now()}`;
  await dockerOk(['create', '--name', name, image]);
  try {
    const tar = await new Promise((resolve, reject) => {
      const child = spawn('docker', ['cp', `${name}:${path}`, '-']);
      const chunks = [];
      child.stdout.on('data', (d) => chunks.push(d));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`docker cp ${path} failed`))));
    });
    return tarFileSizes(tar);
  } finally {
    await removeContainer(name);
  }
}

/** Parses a tar archive and returns { total, files: Map<path, size> } of its regular files. */
function tarFileSizes(buf) {
  const files = new Map();
  let total = 0;
  let offset = 0;
  let longName;
  while (offset + 512 <= buf.length) {
    const header = buf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start, len) => header.subarray(start, start + len).toString('utf8').replace(/\0.*$/s, '').trim();
    let name = field(0, 100);
    const prefix = field(345, 155);
    if (prefix) name = `${prefix}/${name}`;
    const size = parseInt(field(124, 12) || '0', 8);
    const type = String.fromCharCode(header[156]);
    const dataBlocks = Math.ceil(size / 512) * 512;
    if (type === 'L') longName = buf.subarray(offset + 512, offset + 512 + size).toString('utf8').replace(/\0.*$/s, '');
    else {
      if (longName) name = longName;
      longName = undefined;
      if (type === '0' || type === '\0') {
        files.set(name, size);
        total += size;
      }
    }
    offset += 512 + dataBlocks;
  }
  return { total, files };
}
