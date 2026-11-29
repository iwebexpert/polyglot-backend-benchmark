// Environment metadata recorded with every run: the host (passed in by make, without
// host or user names), the Docker engine and VM, and the exact images used.
import { api, docker } from '../lib/docker.mjs';
import { K6_IMAGE, NGINX_IMAGE } from './common.mjs';

const BASE_IMAGES = [
  'golang:1.27.4',
  'node:24.22.3-trixie-slim',
  'mcr.microsoft.com/dotnet/sdk:10.0.404',
  'mcr.microsoft.com/dotnet/aspnet:10.0.15-noble-chiseled',
  'gradle:9.9.1-jdk25-noble@sha256:f08dd054e21b26be04f62b10899dcd3e61990bf30e592a7927373aa873e40a90',
  'eclipse-temurin:25.0.5_8-jre-noble',
  'rust:1.100.0-trixie',
  'gcr.io/distroless/cc-debian13:nonroot',
  'dunglas/frankenphp:1.13.5-php8.5.12-trixie@sha256:667c5fffd348d9c3c260803d75956f1d9aace7e4b7331d8893de6f101d7e0e57',
  'composer:2.11.2',
  'debian:13.7-slim@sha256:a72b4433de1cf7d6bae0c4cee74d0547f58601a643b3375f070c51600d63b6b2',
  'python:3.14.10-slim-trixie',
  'ghcr.io/astral-sh/uv:0.13.8',
  'ghcr.io/astral-sh/uv:0.13.8-python3.14-trixie-slim',
  NGINX_IMAGE,
  K6_IMAGE,
  'alpine:3.22',
  'docker:29.9.3-cli',
];

export async function runEnv(ctx) {
  const info = await api('/info');
  const version = await api('/version');
  const images = {};
  for (const image of BASE_IMAGES) {
    // The digest of the local copy; the registry is asked only for images not pulled yet.
    const local = await docker(['image', 'inspect', '--format', '{{json .RepoDigests}}', image]);
    if (local.code === 0 && JSON.parse(local.stdout)[0]) {
      images[image] = JSON.parse(local.stdout)[0].split('@')[1];
      continue;
    }
    // A reference pinned by digest names it; images only used as build stages are not stored locally.
    const pinned = image.split('@')[1];
    if (pinned) {
      images[image] = pinned;
      continue;
    }
    // Docker Hub limits anonymous requests; mirror.gcr.io serves the same images with the same digests.
    const inspect = async (ref) => {
      const remote = await docker(['buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest.Digest}}', ref]);
      return remote.code === 0 ? JSON.parse(remote.stdout) : null;
    };
    const dockerHub = !image.split('/')[0].includes('.') || image.split('/').length === 1;
    images[image] = (await inspect(image)) ?? (dockerHub ? await inspect(`mirror.gcr.io/${image.includes('/') ? image : `library/${image}`}`) : null);
  }
  let host = null;
  try {
    host = JSON.parse(process.env.HOST_INFO ?? 'null');
  } catch {}
  const env = {
    date: new Date().toISOString(),
    mode: ctx.mode,
    host,
    docker: {
      engine: version.Version,
      apiVersion: version.ApiVersion,
      operatingSystem: info.OperatingSystem,
      kernel: info.KernelVersion,
      architecture: info.Architecture,
      cpus: info.NCPU,
      memoryBytes: info.MemTotal,
      cgroup: info.CgroupVersion,
      storageDriver: info.Driver,
    },
    runner: { node: process.version },
    layout: ctx.layout,
    memoryLimit: ctx.config.memory,
    images,
  };
  ctx.save('environment', env);
  return env;
}
