from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum

MIN_TERM_YEARS = 5
MAX_TERM_YEARS = 30


class PropertyType(StrEnum):
    """The kind of property being bought; the value is the wire code, also used in messages."""

    NEW_BUILDING = "new_building"
    SECONDARY = "secondary"


class ReasonCode(StrEnum):
    """Why a program is unavailable. Clients branch on codes; messages are for people."""

    DOWN_PAYMENT_TOO_LOW = "down_payment_too_low"
    PROPERTY_TYPE_NOT_ALLOWED = "property_type_not_allowed"
    FAMILY_PROGRAM_REQUIRED = "family_program_required"


@dataclass(frozen=True, slots=True)
class Application:
    """What a borrower submits to get offers."""

    price: Decimal
    down_payment: Decimal
    term_years: int
    property_type: PropertyType  # a closed enum: an unknown value cannot get this far
    family_program: bool  # the borrower meets the family mortgage program conditions


@dataclass(frozen=True, slots=True)
class Program:
    """A bank mortgage program. Percent values are plain numbers: 6 means 6%."""

    id: str
    name: str
    annual_rate: Decimal
    min_down_payment_percent: Decimal
    property_types: tuple[PropertyType, ...]  # allowed property types; empty means any
    family_program_only: bool


@dataclass(frozen=True, slots=True)
class TermsUpdate:
    """Program terms to change; `None` fields stay as they are."""

    annual_rate: Decimal | None = None
    min_down_payment_percent: Decimal | None = None


@dataclass(frozen=True, slots=True)
class Payment:
    monthly: Decimal  # fixed monthly payment
    total: Decimal  # monthly × number of months
    overpayment: Decimal  # total − principal


@dataclass(frozen=True, slots=True)
class Reason:
    code: ReasonCode
    message: str


@dataclass(frozen=True, slots=True)
class Unavailable:
    """Every reason a program cannot be offered; never empty."""

    reasons: tuple[Reason, ...]


@dataclass(frozen=True, slots=True)
class Offer:
    """The outcome of matching an application against one program: a payment or the reasons, never both."""

    program: Program
    loan_amount: Decimal
    outcome: Payment | Unavailable


@dataclass(frozen=True, slots=True)
class FieldError:
    """A rule an input violates: the field (its wire name), a message for people and the offending value."""

    field: str
    message: str
    value: Decimal | int


class InvalidInput(Exception):  # noqa: N818 (named after the outcome, like Problem)
    """The input breaks one or more business rules; `errors` lists every one of them."""

    def __init__(self, errors: list[FieldError]) -> None:
        super().__init__(", ".join(f"{e.field} {e.message}" for e in errors))
        self.errors = errors
