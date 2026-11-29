"""API tests: the application is called in-process through FastAPI's TestClient (no network)."""

import json
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from httpx2 import Response

from mortgage_lab.api import create_app

VALID: dict[str, Any] = {
    "price": "10000000",
    "downPayment": "2000000",
    "termYears": 20,
    "propertyType": "new_building",
    "familyProgram": True,
}
REMOVE = object()  # marks a field to leave out of the request


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app())


def post(client: TestClient, path: str, body: str) -> Response:
    return client.post(path, content=body, headers={"Content-Type": "application/json"})


def patch(client: TestClient, path: str, body: str) -> Response:
    return client.patch(path, content=body, headers={"Content-Type": "application/json"})


def with_changes(changes: dict[str, Any]) -> str:
    """The valid request with some fields replaced; REMOVE leaves a field out."""
    request = {**VALID, **changes}
    return json.dumps({k: v for k, v in request.items() if v is not REMOVE})


def error_locations(response: Response) -> list[str]:
    """Asserts a 422 problem response and returns its sorted error locations."""
    assert response.status_code == 422, response.text
    assert response.headers["content-type"] == "application/problem+json"
    return sorted(e["location"] for e in response.json()["errors"])


def test_lists_programs(client: TestClient) -> None:
    response = client.get("/api/programs")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {
        "programs": [
            {
                "id": "bank-a",
                "name": "Bank A",
                "annualRate": "6.00",
                "minDownPaymentPercent": "20.00",
                "propertyTypes": ["new_building"],
                "familyProgramOnly": True,
            },
            {
                "id": "bank-b",
                "name": "Bank B",
                "annualRate": "12.00",
                "minDownPaymentPercent": "30.00",
                "propertyTypes": [],
                "familyProgramOnly": False,
            },
            {
                "id": "bank-c",
                "name": "Bank C",
                "annualRate": "14.00",
                "minDownPaymentPercent": "15.00",
                "propertyTypes": [],
                "familyProgramOnly": False,
            },
        ]
    }


def test_calculates_offers(client: TestClient) -> None:
    response = post(client, "/api/calculate", with_changes({}))
    assert response.status_code == 200
    assert response.json() == {
        "offers": [
            {
                "programId": "bank-a",
                "programName": "Bank A",
                "available": True,
                "annualRate": "6.00",
                "loanAmount": "8000000.00",
                "reasons": [],
                "payment": {"monthly": "57314.48", "total": "13755475.20", "overpayment": "5755475.20"},
            },
            {
                "programId": "bank-b",
                "programName": "Bank B",
                "available": False,
                "annualRate": "12.00",
                "loanAmount": "8000000.00",
                "reasons": [
                    {
                        "code": "down_payment_too_low",
                        "message": "down payment must be at least 30% of the price (3000000.00)",
                    }
                ],
            },
            {
                "programId": "bank-c",
                "programName": "Bank C",
                "available": True,
                "annualRate": "14.00",
                "loanAmount": "8000000.00",
                "reasons": [],
                "payment": {"monthly": "99481.66", "total": "23875598.40", "overpayment": "15875598.40"},
            },
        ]
    }


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        # Stage 1: structure, checked by the strict Pydantic models before any business rule.
        pytest.param({"termYears": 4}, ["body.termYears"], id="term_below_minimum"),
        pytest.param({"termYears": 31}, ["body.termYears"], id="term_above_maximum"),
        pytest.param({"termYears": 20.5}, ["body.termYears"], id="fractional_term"),
        pytest.param({"propertyType": "villa"}, ["body.propertyType"], id="unknown_property_type"),
        pytest.param({"price": 10_000_000}, ["body.price"], id="amount_as_json_number"),
        pytest.param({"termYears": "20"}, ["body.termYears"], id="number_as_json_string"),
        pytest.param({"familyProgram": "true"}, ["body.familyProgram"], id="boolean_as_json_string"),
        pytest.param({"downPayment": "-1"}, ["body.downPayment"], id="negative_amount"),
        pytest.param({"price": "100.001"}, ["body.price"], id="three_fractional_digits"),
        pytest.param({"price": "1234567890123"}, ["body.price"], id="thirteen_integer_digits"),
        pytest.param({"price": "١٠٠"}, ["body.price"], id="non_ascii_digits"),
        pytest.param({"price": "100\n"}, ["body.price"], id="trailing_newline"),
        pytest.param({"price": None}, ["body.price"], id="null_amount"),
        pytest.param({"familyProgram": REMOVE}, ["body.familyProgram"], id="missing_field"),
        pytest.param({"income": "1"}, ["body.income"], id="unknown_field"),
        pytest.param({"down_payment": "1"}, ["body.down_payment"], id="python_field_name"),
        pytest.param(
            {"termYears": 3, "propertyType": "villa"}, ["body.propertyType", "body.termYears"], id="several_errors"
        ),
        pytest.param(
            {"price": 1, "termYears": "x", "income": "1"},
            ["body.income", "body.price", "body.termYears"],
            id="every_structural_error_at_once",
        ),
        # Business rules run only on structurally valid input.
        pytest.param({"termYears": 3, "downPayment": "20000000"}, ["body.termYears"], id="structure_is_checked_first"),
        # Stage 2: business rules, checked by the domain code.
        pytest.param({"price": "0", "downPayment": "0"}, ["body.downPayment", "body.price"], id="zero_price"),
        pytest.param({"downPayment": "10000000"}, ["body.downPayment"], id="down_payment_equal_to_price"),
    ],
)
def test_rejects_invalid_calculations(client: TestClient, changes: dict[str, Any], expected: list[str]) -> None:
    assert error_locations(post(client, "/api/calculate", with_changes(changes))) == expected


@pytest.mark.parametrize("body", ["[]", '"x"', "null", ""], ids=["array", "string", "null", "empty"])
def test_rejects_a_body_that_is_not_an_object(client: TestClient, body: str) -> None:
    assert error_locations(post(client, "/api/calculate", body)) == ["body"]


def test_reports_business_errors_in_the_problem_format(client: TestClient) -> None:
    response = post(client, "/api/calculate", with_changes({"downPayment": "10000000.00"}))
    assert response.status_code == 422
    assert response.json() == {
        "status": 422,
        "title": "Unprocessable Entity",
        "detail": "validation failed",
        "errors": [
            {"location": "body.downPayment", "message": "must be less than the property price", "value": "10000000"}
        ],
    }


def test_reports_structural_errors_with_message_and_value(client: TestClient) -> None:
    errors = post(client, "/api/calculate", with_changes({"termYears": "20", "familyProgram": REMOVE})).json()["errors"]
    assert errors == [
        {"location": "body.termYears", "message": "Input should be a valid integer", "value": "20"},
        {"location": "body.familyProgram", "message": "Field required"},
    ]


def test_updates_terms_used_by_the_next_calculation(client: TestClient) -> None:
    response = patch(client, "/api/programs/bank-b", '{"annualRate":"5.5","minDownPaymentPercent":"20"}')
    assert response.status_code == 200
    assert response.json() == {
        "id": "bank-b",
        "name": "Bank B",
        "annualRate": "5.50",
        "minDownPaymentPercent": "20.00",
        "propertyTypes": [],
        "familyProgramOnly": False,
    }
    offer = post(client, "/api/calculate", with_changes({})).json()["offers"][1]
    assert (offer["available"], offer["annualRate"]) == (True, "5.50")


def test_keeps_terms_that_are_not_sent(client: TestClient) -> None:
    response = patch(client, "/api/programs/bank-a", '{"minDownPaymentPercent":"10.5"}')
    assert (response.json()["annualRate"], response.json()["minDownPaymentPercent"]) == ("6.00", "10.50")


def test_returns_404_for_an_unknown_program(client: TestClient) -> None:
    response = patch(client, "/api/programs/missing", '{"annualRate":"5"}')
    assert response.status_code == 404
    assert response.headers["content-type"] == "application/problem+json"
    assert response.json() == {"status": 404, "title": "Not Found", "detail": "program not found"}


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        pytest.param("{}", "body", id="empty_patch"),
        pytest.param('{"annualRate":"100"}', "body.annualRate", id="rate_out_of_pattern_range"),
        pytest.param('{"annualRate":5}', "body.annualRate", id="rate_as_json_number"),
        pytest.param('{"annualRate":null}', "body.annualRate", id="rate_as_null"),
        pytest.param('{"annualRate":"5","fee":"1"}', "body.fee", id="unknown_field"),
        pytest.param('{"annualRate":"0"}', "body.annualRate", id="zero_rate_business_rule"),
    ],
)
def test_rejects_invalid_updates(client: TestClient, body: str, expected: str) -> None:
    assert error_locations(patch(client, "/api/programs/bank-a", body)) == [expected]


def test_rejects_invalid_terms_with_the_domain_message(client: TestClient) -> None:
    response = patch(client, "/api/programs/bank-a", '{"annualRate":"0.00","minDownPaymentPercent":"99.99"}')
    assert response.json()["errors"] == [
        {"location": "body.annualRate", "message": "must be greater than 0 and less than 100", "value": "0"}
    ]


def test_rejects_a_too_long_program_id(client: TestClient) -> None:
    assert error_locations(patch(client, f"/api/programs/{'x' * 65}", '{"annualRate":"5"}')) == ["path.id"]


@pytest.mark.parametrize(
    "body",
    [
        b"{bad",
        b'{"price":"1"',
        b'{"price":"1","termYears":NaN}',
        b'{"price":"1","termYears":-Infinity}',
        b'{"price":"\xff"}',
        with_changes({}).encode("utf-16"),
    ],
    ids=["syntax_error", "truncated", "nan_literal", "infinity_literal", "invalid_utf8", "utf16"],
)
def test_rejects_malformed_json(client: TestClient, body: bytes) -> None:
    response = client.post("/api/calculate", content=body, headers={"Content-Type": "application/json"})
    assert response.status_code == 400, response.text
    assert response.headers["content-type"] == "application/problem+json"
    assert response.json()["detail"] == "malformed JSON"


def test_rejects_a_body_that_is_not_json(client: TestClient) -> None:
    response = client.post("/api/calculate", content=b"\xff\xfe", headers={"Content-Type": "text/plain"})
    assert error_locations(response) == ["body"]


@pytest.mark.parametrize(
    ("method", "path", "status"),
    [("GET", "/api/missing", 404), ("GET", "/", 404), ("GET", "/api/calculate", 405), ("DELETE", "/api/programs", 405)],
)
def test_answers_unknown_routes_with_a_problem(client: TestClient, method: str, path: str, status: int) -> None:
    response = client.request(method, path)
    assert response.status_code == status
    assert response.headers["content-type"] == "application/problem+json"
    assert response.json()["status"] == status


@pytest.mark.parametrize(
    ("path", "content_type"),
    [("/docs", "text/html"), ("/openapi.json", "application/json"), ("/openapi.yaml", "application/yaml")],
    ids=["scalar", "openapi_json", "openapi_yaml"],
)
def test_serves_the_docs(client: TestClient, path: str, content_type: str) -> None:
    response = client.get(path)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith(content_type)


def test_serves_the_same_document_as_json_and_yaml(client: TestClient) -> None:
    document = client.get("/openapi.json").json()
    assert yaml.safe_load(client.get("/openapi.yaml").text) == document
    assert document["openapi"].startswith("3.1")


def test_pins_scalar_without_the_agent_or_telemetry(client: TestClient) -> None:
    page = client.get("/docs").text
    assert "@scalar/api-reference@1.85.0" in page
    assert "agent: { disabled: true }" in page
    assert "telemetry: false" in page


def test_openapi_file_is_up_to_date(client: TestClient) -> None:
    """The committed contract must match the code; regenerate it with `make python-openapi`."""
    committed = json.loads((Path(__file__).parent.parent / "openapi.json").read_text(encoding="utf-8"))
    assert committed == client.get("/openapi.json").json(), "openapi.json is out of date: run `make python-openapi`"
