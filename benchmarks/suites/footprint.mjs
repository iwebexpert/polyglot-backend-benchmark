// Size of what is shipped: the production image and the application artifact inside it.
import { imageSize, pathSize } from '../lib/docker.mjs';
import { buildImage, pull } from './common.mjs';

const ARTIFACTS = {
  go: { path: '/server', what: 'static binary', base: null },
  nest: { path: '/app', what: 'dist/ + production node_modules/', base: 'node:24.22.3-trixie-slim' },
  dotnet: { path: '/app', what: 'published application (framework-dependent)', base: 'mcr.microsoft.com/dotnet/aspnet:10.0.15-noble-chiseled' },
  kotlin: { path: '/app/app.jar', what: 'Spring Boot executable jar', base: 'eclipse-temurin:25.0.5_8-jre-noble' },
  rust: { path: '/server', what: 'binary (glibc, dynamically linked)', base: 'gcr.io/distroless/cc-debian13:nonroot' },
  java: { path: '/app/app.jar', what: 'Spring Boot executable jar', base: 'eclipse-temurin:25.0.5_8-jre-noble' },
  php: { path: '/app', what: 'sources + production vendor/ + warmed cache (the server binary is extra)', base: 'debian:13.7-slim' },
  python: { path: '/app/.venv', what: 'virtual environment: dependencies + the application wheel', base: 'python:3.14.10-slim-trixie' },
};

export async function runFootprint(ctx) {
  const result = { backends: {} };
  for (const b of ctx.config.backends) {
    const image = await buildImage(ctx, b, 'prod');
    const a = ARTIFACTS[b];
    const files = await pathSize(image, a.path);
    const entry = {
      imageBytes: await imageSize(image),
      baseImage: a.base ?? 'scratch',
      baseImageBytes: a.base ? (await pull(a.base), await imageSize(a.base)) : 0, // BuildKit does not keep base images in the image store
      artifact: a.what,
      artifactBytes: files.total,
      artifactFiles: files.files.size,
    };
    if (b === 'nest') {
      const sum = (prefix) => [...files.files].filter(([p]) => p.includes(prefix)).reduce((s, [, n]) => s + n, 0);
      entry.breakdown = { dist: sum('/dist/'), nodeModules: sum('/node_modules/') };
    }
    result.backends[b] = entry;
    ctx.log(`footprint ${b}: image ${(entry.imageBytes / 1e6).toFixed(1)} MB, artifact ${(entry.artifactBytes / 1e6).toFixed(1)} MB (${entry.artifactFiles} files)`);
  }
  ctx.save('footprint', result);
  return result;
}
