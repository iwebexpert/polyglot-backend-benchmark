"""The application served by `fastapi run` (production) and `fastapi dev` (development).

The entry point is declared in pyproject.toml (`[tool.fastapi] entrypoint`). ACCESS_LOG=false (set in the
production image) turns off Uvicorn's request log, as Uvicorn's own `--no-access-log` does; `fastapi run`
has no such option, and the other backends log no requests in production.
"""

import logging
import os

from .api import create_app

if os.environ.get("ACCESS_LOG", "true").lower() == "false":
    access_log = logging.getLogger("uvicorn.access")
    access_log.handlers.clear()
    access_log.propagate = False

app = create_app()
