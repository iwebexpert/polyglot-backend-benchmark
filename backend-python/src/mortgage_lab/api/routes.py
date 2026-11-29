"""The three operations. Handlers are `async def`: they never wait for anything, so FastAPI runs them on the
event loop instead of sending them to its thread pool."""

import json
from collections.abc import Callable, Coroutine
from typing import Annotated, Any, NoReturn, cast

from fastapi import APIRouter, Depends, Path, Request, Response
from fastapi.routing import APIRoute

from ..domain import InvalidInput, calculate
from ..store import ProgramNotFoundError, ProgramStore
from .contract import CalculateRequest, CalculateResponse, Offer, Program, ProgramList, UpdateProgramRequest
from .problem import ErrorModel, Problem

PROGRAM_ID_MAX_LENGTH = 64


def not_json(constant: str) -> NoReturn:
    raise json.JSONDecodeError(f"{constant} is not a JSON value", constant, 0)


class JsonRequest(Request):
    """A request whose body must be JSON as RFC 8259 defines it: UTF-8 text without NaN or Infinity.

    Python's parser also accepts those constants and UTF-16 or UTF-32 bytes; FastAPI answers a JSONDecodeError
    with a "json_invalid" error, which the app turns into a 400.
    """

    async def json(self) -> Any:
        if not hasattr(self, "_strict_json"):
            body = await self.body()
            try:
                text = body.decode("utf-8")
            except UnicodeDecodeError as e:
                raise json.JSONDecodeError("invalid UTF-8", body.decode("utf-8", "replace"), e.start) from e
            self._strict_json = json.loads(text, parse_constant=not_json)
        return self._strict_json


class JsonRoute(APIRoute):
    """FastAPI's route with JsonRequest (FastAPI's documented way to customise the request class)."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            return await handler(JsonRequest(request.scope, request.receive))

        return handle


async def program_store(request: Request) -> ProgramStore:
    return cast(ProgramStore, request.app.state.program_store)


Store = Annotated[ProgramStore, Depends(program_store)]


def problem(description: str) -> dict[str, Any]:
    """An error response in the OpenAPI document (moved to application/problem+json by the app)."""
    return {"model": ErrorModel, "description": description}


router = APIRouter(prefix="/api", route_class=JsonRoute)


@router.get(
    "/programs",
    operation_id="list-programs",
    tags=["Programs"],
    summary="List bank programs",
    description="Returns all bank programs with their current terms and eligibility conditions.",
    response_description="OK",
    responses={"default": problem("Error")},
)
async def list_programs(store: Store) -> ProgramList:
    return ProgramList(programs=[Program.of(p) for p in store.list()])


@router.post(
    "/calculate",
    operation_id="calculate-offers",
    tags=["Calculator"],
    summary="Calculate mortgage offers",
    description="""Calculates an offer for every program.

Invalid input is rejected with **422** in one error format, in two stages:
1. **Structure** (Pydantic, strict models): required fields, JSON types, string patterns, `termYears` range, \
`propertyType` values, unknown fields.
2. **Business rules** (domain code): `price > 0`, `downPayment < price`.

An unavailable program is **not** an error: its offer has `available: false`, no `payment` and a list of `reasons`.""",
    response_description="OK",
    responses={422: problem("Unprocessable Entity"), 500: problem("Internal Server Error")},
)
async def calculate_offers(application: CalculateRequest, store: Store) -> CalculateResponse:
    try:
        offers = calculate(application.to_domain(), store.list())
    except InvalidInput as e:
        raise Problem.from_domain(e.errors) from e
    return CalculateResponse(offers=[Offer.of(o) for o in offers])


@router.patch(
    "/programs/{id}",
    operation_id="update-program",
    tags=["Programs"],
    summary="Update program terms",
    description="Changes the interest rate and/or the minimum down payment. Fields that are not sent stay unchanged. "
    "New terms apply to subsequent calculations.",
    response_description="OK",
    responses={404: problem("Not Found"), 422: problem("Unprocessable Entity"), 500: problem("Internal Server Error")},
)
async def update_program(
    program_id: Annotated[
        str, Path(alias="id", max_length=PROGRAM_ID_MAX_LENGTH, description="Program ID.", examples=["bank-a"])
    ],
    update: UpdateProgramRequest,
    store: Store,
) -> Program:
    try:
        return Program.of(store.update_terms(program_id, update.to_domain()))
    except ProgramNotFoundError as e:
        raise Problem.not_found("program not found") from e
    except InvalidInput as e:
        raise Problem.from_domain(e.errors) from e
