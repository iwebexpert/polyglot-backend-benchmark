# The official Python image (Debian trixie, slim) in every stage, and uv from its official image.
# Python 3.14: PyYAML (pulled in by uvicorn[standard]) had no Python 3.15 wheels before 2026-11-15.

# Development and tools: Python and uv; the source and the virtual environment come from bind mounts
# and volumes (compose.yaml).
FROM python:3.14.10-slim-trixie AS dev
COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /uvx /usr/local/bin/
ENV UV_PROJECT_ENVIRONMENT=/venv \
    UV_CACHE_DIR=/cache/uv \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PYTHONPYCACHEPREFIX=/cache/pycache \
    MYPY_CACHE_DIR=/cache/mypy \
    RUFF_CACHE_DIR=/cache/ruff
WORKDIR /src

# Production virtual environment: the locked dependencies, then the application installed as a package
# (not editable), with bytecode compiled ahead of time. https://docs.astral.sh/uv/guides/integration/docker/
FROM python:3.14.10-slim-trixie AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /usr/local/bin/
ENV UV_PROJECT_ENVIRONMENT=/app/.venv \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never
WORKDIR /src
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    uv sync --locked --no-dev --no-install-project
COPY pyproject.toml uv.lock ./
COPY src src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --no-editable

# The runtime of both images below: the same Python image, the virtual environment, a non-root user.
FROM python:3.14.10-slim-trixie AS runtime
RUN useradd --system --no-create-home --uid 10001 app
COPY --from=build /app/.venv /app/.venv
ENV PATH=/app/.venv/bin:$PATH
WORKDIR /app
USER app

# In-process financial benchmark (benchmarks/README.md): the production runtime plus the harness script.
FROM runtime AS bench
COPY bench/compute.py /app/bench/compute.py
ENTRYPOINT ["python", "/app/bench/compute.py"]

# Production: `fastapi run` (Uvicorn with uvloop and httptools), one process, as FastAPI's container
# guide recommends (https://fastapi.tiangolo.com/deployment/docker/); no request log, like the other backends.
FROM runtime AS prod
ENV ACCESS_LOG=false
EXPOSE 8080
CMD ["fastapi", "run", "--entrypoint", "mortgage_lab.main:app", "--host", "0.0.0.0", "--port", "8080"]
