# The shared frontend as static files behind nginx. /api is proxied to the backend
# named by BACKEND (go, nest, dotnet, kotlin, rust, java, php or python: a service of the
# root compose.yaml).
# Build context: the repository root (the frontend imports the contracts workspace).
FROM node:24.22.3-trixie-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY contracts/package.json contracts/
COPY frontend/package.json frontend/
COPY tools/package.json tools/
RUN npm ci --no-audit --no-fund
COPY contracts contracts
COPY frontend frontend
RUN npm run build -w frontend

FROM nginx:1.30.8-alpine
ENV BACKEND=go
COPY frontend/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/frontend/dist /usr/share/nginx/html
