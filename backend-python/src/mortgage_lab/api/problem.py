"""RFC 9457 problem details, in the same shape as the other backends (Huma's):
`{status, title, detail, errors: [{location, message, value}]}`, sent as `application/problem+json`.
"""

from collections.abc import Mapping, Sequence
from http import HTTPStatus
from typing import Any

from pydantic import MISSING, Field
from starlette.responses import Response

from ..domain import FieldError, plain
from .contract import ResponseModel

PROBLEM_JSON = "application/problem+json"


class ErrorDetail(ResponseModel):
    location: str = Field(description="Where the error occurred, e.g. 'body.downPayment' or 'path.id'")
    message: str = Field(description="Error message text")
    value: Any | MISSING = Field(default=MISSING, description="The value at the given location")


class ErrorModel(ResponseModel):
    status: int = Field(description="HTTP status code", examples=[400], json_schema_extra={"format": "int32"})
    title: str = Field(
        description="A short, human-readable summary of the problem type. "
        "This value should not change between occurrences of the error.",
        examples=["Bad Request"],
    )
    detail: str = Field(
        description="A human-readable explanation specific to this occurrence of the problem.",
        examples=["validation failed"],
    )
    errors: list[ErrorDetail] | MISSING = Field(
        default=MISSING, description="Optional list of individual error details"
    )


class Problem(Exception):  # noqa: N818 (an HTTP answer, raised to end the request)
    """An error answer. Raise it from a handler; the app's exception handler turns it into the response."""

    def __init__(
        self,
        status: HTTPStatus,
        detail: str,
        errors: Sequence[ErrorDetail] = (),
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail
        self.errors = list(errors)
        self.headers = headers

    @classmethod
    def validation(cls, errors: Sequence[ErrorDetail]) -> Problem:
        return cls(HTTPStatus.UNPROCESSABLE_ENTITY, "validation failed", errors)

    @classmethod
    def not_found(cls, detail: str) -> Problem:
        return cls(HTTPStatus.NOT_FOUND, detail)

    @classmethod
    def from_domain(cls, errors: Sequence[FieldError]) -> Problem:
        """Business-rule violations of the domain, located in the request body."""
        return cls.validation(
            [
                ErrorDetail(
                    location=f"body.{e.field}",
                    message=e.message,
                    value=e.value if isinstance(e.value, int) else plain(e.value),
                )
                for e in errors
            ]
        )

    def response(self) -> Response:
        # RFC 9110 renamed 422 "Unprocessable Content"; every backend here still says "Entity".
        title = "Unprocessable Entity" if self.status == HTTPStatus.UNPROCESSABLE_ENTITY else self.status.phrase
        body = ErrorModel(
            status=self.status.value, title=title, detail=self.detail, errors=self.errors if self.errors else MISSING
        )
        return Response(
            body.model_dump_json(by_alias=True),
            status_code=self.status.value,
            headers=self.headers,
            media_type=PROBLEM_JSON,
        )
