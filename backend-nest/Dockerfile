# Production image: compiled JavaScript and production dependencies on the Node.js slim image
# (non-root, native arm64/amd64).
FROM node:24.22.3-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json tsconfig.bench.json nest-cli.json ./
COPY src src
COPY bench bench
RUN npm run build && npx tsc -p tsconfig.bench.json && npm prune --omit=dev --no-audit --no-fund

# In-process financial benchmark (benchmarks/README.md): same base image as production.
FROM node:24.22.3-trixie-slim AS bench
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist-bench dist-bench
USER node
ENTRYPOINT ["node", "dist-bench/bench/compute.js"]

FROM node:24.22.3-trixie-slim AS prod
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
