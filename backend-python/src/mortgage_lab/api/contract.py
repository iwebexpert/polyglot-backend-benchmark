"""The wire contract: decimal strings, request and response models and their mapping to and from the domain.

Field names, patterns, descriptions and examples match the other backends (Go's spec is the reference).
Every model is strict (no coercion: "20" is not an integer, 20 is not a string) and forbids unknown fields.
"""

from collections.abc import Callable
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Self

from pydantic import (
    MISSING,
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    PlainValidator,
    WithJsonSchema,
    model_validator,
)
from pydantic.alias_generators import to_camel
from pydantic.config import JsonDict
from pydantic_core import PydanticCustomError

from .. import domain

# ---------------------------------------------------------------------------
# Decimal strings. Money never travels as a JSON number: JavaScript would parse it into a binary float.
# Each type is a named type alias, so the OpenAPI document gets one reusable component per type.
# ---------------------------------------------------------------------------

MONEY_INPUT_PATTERN = r"^\d{1,12}(\.\d{1,2})?$"
MONEY_PATTERN = r"^-?\d+\.\d{2}$"
PERCENT_PATTERN = r"^\d{1,2}(\.\d{1,2})?$"


def parse_decimal(text: str, max_integer_digits: int) -> Decimal | None:
    r"""Parses `^\d{1,max_integer_digits}(\.\d{1,2})?$` with ASCII digits only into an exact decimal.

    Checked by hand rather than with Pydantic's `pattern`: its regular expressions match any Unicode digit
    for `\d` (Arabic-Indic digits included), and Python's `$` also matches before a final newline.
    """
    integer, dot, fraction = text.partition(".")

    def digits(part: str, most: int) -> bool:
        return 1 <= len(part) <= most and part.isascii() and part.isdigit()

    if not digits(integer, max_integer_digits) or (dot and not digits(fraction, 2)):
        return None
    return Decimal(text)


def decimal_string(pattern: str, max_integer_digits: int) -> PlainValidator:
    """A JSON string matching `pattern`, as a Decimal. A Decimal passes as it is: only code can send one."""

    def parse(value: object) -> Decimal:
        if isinstance(value, Decimal):
            return value
        if not isinstance(value, str):
            raise PydanticCustomError("string_type", "Input should be a valid string")
        parsed = parse_decimal(value, max_integer_digits)
        if parsed is None:
            raise PydanticCustomError(
                "string_pattern_mismatch", "String should match pattern '{pattern}'", {"pattern": pattern}
            )
        return parsed

    return PlainValidator(parse)


def string_schema(pattern: str, description: str, example: str) -> WithJsonSchema:
    return WithJsonSchema({"description": description, "examples": [example], "pattern": pattern, "type": "string"})


as_fixed = PlainSerializer(domain.fixed, return_type=str)

type MoneyInput = Annotated[
    Decimal,
    decimal_string(MONEY_INPUT_PATTERN, 12),
    string_schema(
        MONEY_INPUT_PATTERN,
        "Non-negative amount in US dollars: a decimal string with up to 12 integer and 2 fractional digits.",
        "500000.00",
    ),
]
type Money = Annotated[
    Decimal,
    as_fixed,
    string_schema(MONEY_PATTERN, "Amount in US dollars: a decimal string with exactly 2 fractional digits.", "2398.20"),
]
type Percent = Annotated[
    Decimal,
    decimal_string(PERCENT_PATTERN, 2),
    as_fixed,
    string_schema(
        PERCENT_PATTERN, "Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.", "6.00"
    ),
]


def enum_code[E: StrEnum](enum: type[E]) -> PlainValidator:
    """A member of a domain enum from its code, a JSON string.

    FastAPI validates the parsed JSON in Python mode, where a strict enum would accept only members; and a
    plain validator keeps the domain enum out of the OpenAPI document (it would take the component's name).
    """

    def parse(value: object) -> E:
        if isinstance(value, enum):
            return value
        if isinstance(value, str) and value in enum:
            return enum(value)
        expected = " or ".join(f"'{member.value}'" for member in enum)
        raise PydanticCustomError("enum", "Input should be {expected}", {"expected": expected})

    return PlainValidator(parse)


def enum_schema(enum: type[StrEnum], description: str) -> WithJsonSchema:
    return WithJsonSchema({"description": description, "enum": [member.value for member in enum], "type": "string"})


as_code = PlainSerializer(lambda member: member.value, return_type=str)

type PropertyType = Annotated[
    domain.PropertyType,
    enum_code(domain.PropertyType),
    as_code,
    enum_schema(domain.PropertyType, "`new_building` — primary market, `secondary` — resale."),
]
type ReasonCode = Annotated[
    domain.ReasonCode,
    enum_code(domain.ReasonCode),
    as_code,
    enum_schema(domain.ReasonCode, "Machine-readable reason why a program is unavailable."),
]


def object_schema(min_properties: int | None = None) -> Callable[[JsonDict], None]:
    """Removes the titles Pydantic derives from Python names (the other backends' specs have none)."""

    def update(schema: JsonDict) -> None:
        schema.pop("title", None)
        properties = schema.get("properties")
        if isinstance(properties, dict):
            for prop in properties.values():
                if isinstance(prop, dict):
                    prop.pop("title", None)
        if min_properties is not None:
            schema["minProperties"] = min_properties

    return update


class WireModel(BaseModel):
    """A JSON object of the API: camelCase on the wire, strict types, no unknown fields."""

    model_config = ConfigDict(strict=True, extra="forbid", alias_generator=to_camel, json_schema_extra=object_schema())


class ResponseModel(WireModel):
    """A model the API sends: built in code from Python field names."""

    model_config = ConfigDict(validate_by_name=True)


# ---------------------------------------------------------------------------
# Requests
# ---------------------------------------------------------------------------


class CalculateRequest(WireModel):
    price: MoneyInput = Field(description="Property price. Must be greater than 0.", examples=["500000"])
    down_payment: MoneyInput = Field(description="Down payment. Must be less than the price.", examples=["100000"])
    term_years: int = Field(
        ge=domain.MIN_TERM_YEARS,
        le=domain.MAX_TERM_YEARS,
        description="Loan term in years.",
        examples=[30],
        json_schema_extra={"format": "int32"},
    )
    property_type: PropertyType = Field(examples=["new_building"])
    family_program: bool = Field(
        description="The borrower meets the family mortgage program conditions.", examples=[True]
    )

    def to_domain(self) -> domain.Application:
        return domain.Application(
            price=self.price,
            down_payment=self.down_payment,
            term_years=self.term_years,
            property_type=self.property_type,
            family_program=self.family_program,
        )


class UpdateProgramRequest(WireModel):
    # Fields that are not sent stay unchanged; MISSING keeps them optional without allowing null.
    model_config = ConfigDict(json_schema_extra=object_schema(min_properties=1))

    annual_rate: Percent | MISSING = Field(
        default=MISSING, description="New annual interest rate, %. Must be greater than 0.", examples=["5.50"]
    )
    min_down_payment_percent: Percent | MISSING = Field(
        default=MISSING, description="New minimum down payment, % of the property price.", examples=["15.00"]
    )

    @model_validator(mode="after")
    def at_least_one_property(self) -> Self:
        if not self.model_fields_set:
            raise PydanticCustomError("min_properties", "Object should have at least 1 property")
        return self

    def to_domain(self) -> domain.TermsUpdate:
        rate, min_down = self.annual_rate, self.min_down_payment_percent
        return domain.TermsUpdate(
            annual_rate=None if rate is MISSING else rate,
            min_down_payment_percent=None if min_down is MISSING else min_down,
        )


# ---------------------------------------------------------------------------
# Responses
# ---------------------------------------------------------------------------


class Program(ResponseModel):
    id: str = Field(examples=["bank-a"])
    name: str = Field(examples=["Bank A"])
    annual_rate: Percent = Field(description="Annual interest rate, %.")
    min_down_payment_percent: Percent = Field(
        description="Minimum down payment, % of the property price.", examples=["20.00"]
    )
    property_types: list[PropertyType] = Field(
        description="Allowed property types; empty means any.", examples=[["new_building"]]
    )
    family_program_only: bool = Field(description="Only for borrowers who meet the family program conditions.")

    @classmethod
    def of(cls, p: domain.Program) -> Self:
        return cls(
            id=p.id,
            name=p.name,
            annual_rate=p.annual_rate,
            min_down_payment_percent=p.min_down_payment_percent,
            property_types=list(p.property_types),
            family_program_only=p.family_program_only,
        )


class ProgramList(ResponseModel):
    programs: list[Program]


class Payment(ResponseModel):
    monthly: Money = Field(description="Monthly annuity payment.")
    total: Money = Field(description="Sum of all payments.", examples=["863352.00"])
    overpayment: Money = Field(description="Total minus loan amount.", examples=["463352.00"])


class Reason(ResponseModel):
    code: ReasonCode = Field(examples=["down_payment_too_low"])
    message: str = Field(examples=["down payment must be at least 30% of the price (3000000.00)"])


class Offer(ResponseModel):
    program_id: str = Field(examples=["bank-a"])
    program_name: str = Field(examples=["Bank A"])
    available: bool
    annual_rate: Percent = Field(description="Annual interest rate, %.")
    loan_amount: Money = Field(description="Price minus down payment.", examples=["400000.00"])
    payment: Payment | MISSING = Field(default=MISSING, description="Present only when the program is available.")
    reasons: list[Reason] = Field(description="Why the program is unavailable; empty when available.")

    @classmethod
    def of(cls, offer: domain.Offer) -> Self:
        program = offer.program
        match offer.outcome:
            case domain.Payment() as p:
                payment: Payment | MISSING = Payment(monthly=p.monthly, total=p.total, overpayment=p.overpayment)
                reasons: list[Reason] = []
            case domain.Unavailable(unavailable):
                payment = MISSING
                reasons = [Reason(code=r.code, message=r.message) for r in unavailable]
        return cls(
            program_id=program.id,
            program_name=program.name,
            available=payment is not MISSING,
            annual_rate=program.annual_rate,
            loan_amount=offer.loan_amount,
            payment=payment,
            reasons=reasons,
        )


class CalculateResponse(ResponseModel):
    offers: list[Offer] = Field(description="One offer per program, in program order.")
