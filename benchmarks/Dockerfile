# The benchmark runner: Node.js (no npm packages) and the Docker CLI with buildx. It
# starts the backends, the load generator and the measurement containers as siblings
# through the host's Docker socket, so nothing else has to be installed on the host.
FROM docker:29.9.3-cli AS docker

FROM node:24.22.3-trixie-slim
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
# buildx fetches registry tokens on the client side: it needs the CA bundle.
COPY --from=docker /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
WORKDIR /repo
