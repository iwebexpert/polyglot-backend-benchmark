# Development and tools: the official Rust image with rustfmt and clippy.
FROM rust:1.100.0-trixie AS dev
RUN rustup component add rustfmt clippy
WORKDIR /src

# Release build. Cache mounts keep the Cargo registry and target/ between builds.
FROM rust:1.100.0-trixie AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src src
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked --bins \
 && mkdir /out && cp target/release/mortgage-lab target/release/bench /out/

# In-process financial benchmark (benchmarks/README.md): same base image as production.
# distroless/cc: glibc and libgcc only, no shell, non-root. (A static musl build on scratch
# would be smaller, but musl's allocator is slow under concurrent load.)
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:29ee70762214fe8190cea04ef1c0a84a8365879e047ce8f911ae5a5ab2355fa2 AS bench
COPY --from=build /out/bench /bench
ENTRYPOINT ["/bench"]

FROM gcr.io/distroless/cc-debian13:nonroot@sha256:29ee70762214fe8190cea04ef1c0a84a8365879e047ce8f911ae5a5ab2355fa2 AS prod
COPY --from=build /out/mortgage-lab /server
ENV ADDR=0.0.0.0:8080
EXPOSE 8080
ENTRYPOINT ["/server"]
