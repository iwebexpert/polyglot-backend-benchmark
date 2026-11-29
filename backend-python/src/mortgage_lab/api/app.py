"""The FastAPI application: routes, error handlers, the OpenAPI document and the Scalar page."""

import json
from http import HTTPStatus
from typing import Any

import yaml
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse
from pydantic import MISSING
from starlette.exceptions import HTTPException
from starlette.responses import Response

from ..store import ProgramStore
from .problem import PROBLEM_JSON, ErrorDetail, Problem
from .routes import router

TITLE = "Mortgage Lab API (Python)"


class MortgageLabApi(FastAPI):
    def openapi(self) -> dict[str, Any]:
        """FastAPI's generated document with two corrections.

        - Error responses are `application/problem+json`: FastAPI puts the schema of an additional response
          under the route's media type (JSON).
        - Path parameters have no title (FastAPI derives "Id" from the name; the other specs have none).
        """
        if not self.openapi_schema:
            document = super().openapi()
            for operations in document["paths"].values():
                for operation in operations.values():
                    for parameter in operation.get("parameters", []):
                        parameter["schema"].pop("title", None)
                    for status, response in operation["responses"].items():
                        content = response.get("content", {})
                        if not status.startswith("2") and "application/json" in content:
                            content[PROBLEM_JSON] = content.pop("application/json")
            self.openapi_schema = document
        return self.openapi_schema

    def openapi_json(self) -> str:
        return json.dumps(self.openapi(), indent=2, ensure_ascii=False, sort_keys=True) + "\n"

    def openapi_yaml(self) -> str:
        return yaml.safe_dump(self.openapi(), allow_unicode=True, sort_keys=True)


def create_app(store: ProgramStore | None = None) -> MortgageLabApi:
    app = MortgageLabApi(
        title=TITLE,
        version="0.1.0",
        description="Experimental mortgage calculator. All bank programs are fictional.",
        separate_input_output_schemas=False,  # one schema per type, named as in the other backends
        docs_url=None,  # Scalar instead of Swagger UI
        redoc_url=None,
        exception_handlers={
            Problem: problem_response,
            RequestValidationError: invalid_request,
            HTTPException: http_error,
            Exception: internal_error,
        },
    )
    app.state.program_store = store if store is not None else ProgramStore()
    app.include_router(router)

    @app.get("/docs", include_in_schema=False, response_class=HTMLResponse)
    async def docs() -> str:
        return DOCS_PAGE

    @app.get("/openapi.yaml", include_in_schema=False)
    async def openapi_yaml() -> Response:
        return Response(app.openapi_yaml(), media_type="application/yaml")

    return app


async def problem_response(_: Request, exc: Problem) -> Response:
    return exc.response()


async def invalid_request(_: Request, exc: RequestValidationError) -> Response:
    """Pydantic's errors as structural 422 errors, located as `body.<field>` or `path.id`; bad JSON is a 400."""
    errors = exc.errors()
    syntax = [e for e in errors if e["type"] == "json_invalid"]
    if syntax:
        message = f"{syntax[0]['msg']}: {syntax[0].get('ctx', {}).get('error', '')}"
        return Problem(
            HTTPStatus.BAD_REQUEST, "malformed JSON", [ErrorDetail(location="body", message=message)]
        ).response()
    return Problem.validation(
        [
            ErrorDetail(location=".".join(str(part) for part in e["loc"]), message=e["msg"], value=offending_value(e))
            for e in errors
        ]
    ).response()


def offending_value(error: Any) -> Any:
    """The value Pydantic rejected, if it came from JSON: no value for a missing field or a body that is not JSON."""
    value = error.get("input", MISSING)
    if error["type"] == "missing" or not isinstance(value, str | int | float | bool | list | dict | None):
        return MISSING
    return value


async def http_error(_: Request, exc: HTTPException) -> Response:
    """Routing errors (unknown path, wrong method) in the problem format."""
    status = HTTPStatus(exc.status_code)
    detail = "no such endpoint" if status == HTTPStatus.NOT_FOUND else exc.detail
    return Problem(status, detail, headers=exc.headers).response()


async def internal_error(_: Request, __: Exception) -> Response:
    # Starlette sends this answer, then re-raises the exception so that the server logs it.
    return Problem(HTTPStatus.INTERNAL_SERVER_ERROR, "internal error").response()


# Scalar, pinned, without the AI agent, telemetry or the hosted-service toolbar, exactly as in the other backends.
DOCS_PAGE = f"""<!doctype html>
<html>
  <head>
    <title>{TITLE}</title>
    <meta charset='utf-8' />
    <meta name='viewport' content='width=device-width, initial-scale=1' />
  </head>
  <body>
    <div id='app'></div>
    <script src='https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.85.0'></script>
    <script>
      Scalar.createApiReference('#app', {{
        url: '/openapi.json',
        agent: {{ disabled: true }},
        telemetry: false,
        showDeveloperTools: 'never',
      }})
    </script>
  </body>
</html>
"""
