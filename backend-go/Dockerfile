# Production image: a static Go binary on an empty base image (non-root, native arm64/amd64).
FROM golang:1.27.4 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/bench ./cmd/bench

# In-process financial benchmark (benchmarks/README.md): same base image as production.
FROM scratch AS bench
COPY --from=build /out/bench /bench
USER 65532:65532
ENTRYPOINT ["/bench"]

FROM scratch AS prod
COPY --from=build /out/server /server
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/server", "-addr", ":8080", "-access-log=false"]
