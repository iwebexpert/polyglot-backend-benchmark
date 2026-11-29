from collections.abc import Callable, Sequence
from decimal import Decimal

from .annuity import DECIMAL, round_money, round_money_up
from .model import MAX_TERM_YEARS, MIN_TERM_YEARS, Application, FieldError, Program, Reason, ReasonCode

ZERO = Decimal(0)
HUNDRED = Decimal(100)

# ---------------------------------------------------------------------------
# Input validation: the input itself is wrong, the request must be rejected.
# ---------------------------------------------------------------------------

type Check[T] = Callable[[T], FieldError | None]
"""One validation rule. Returns None when the value passes."""


def validate[T](value: T, checks: Sequence[Check[T]]) -> list[FieldError]:
    """Runs all checks and returns every violation at once; empty when the value is valid."""
    return [error for check in checks if (error := check(value)) is not None]


def price_positive(a: Application) -> FieldError | None:
    return FieldError("price", "must be greater than 0", a.price) if a.price <= ZERO else None


def down_payment_not_negative(a: Application) -> FieldError | None:
    return FieldError("downPayment", "must not be negative", a.down_payment) if a.down_payment < ZERO else None


def down_payment_below_price(a: Application) -> FieldError | None:
    if a.down_payment >= a.price:
        return FieldError("downPayment", "must be less than the property price", a.down_payment)
    return None


def term_within_limits(a: Application) -> FieldError | None:
    if not MIN_TERM_YEARS <= a.term_years <= MAX_TERM_YEARS:
        return FieldError("termYears", f"must be within {MIN_TERM_YEARS}..{MAX_TERM_YEARS} years", a.term_years)
    return None


APPLICATION_CHECKS: tuple[Check[Application], ...] = (
    price_positive,
    down_payment_not_negative,
    down_payment_below_price,
    term_within_limits,
)


def annual_rate_in_range(p: Program) -> FieldError | None:
    if not ZERO < p.annual_rate < HUNDRED:
        return FieldError("annualRate", "must be greater than 0 and less than 100", p.annual_rate)
    return None


def min_down_payment_in_range(p: Program) -> FieldError | None:
    if not ZERO <= p.min_down_payment_percent < HUNDRED:
        return FieldError("minDownPaymentPercent", "must be at least 0 and less than 100", p.min_down_payment_percent)
    return None


PROGRAM_CHECKS: tuple[Check[Program], ...] = (annual_rate_in_range, min_down_payment_in_range)

# ---------------------------------------------------------------------------
# Eligibility: the input is valid, but a particular program cannot be offered.
# ---------------------------------------------------------------------------

type Rule = Callable[[Program, Application], Reason | None]
"""One eligibility condition. Returns None when the condition holds."""


def min_down_payment(p: Program, a: Application) -> Reason | None:
    # down_payment / price >= min / 100, rewritten without division to stay exact.
    if DECIMAL.multiply(a.down_payment, HUNDRED) >= DECIMAL.multiply(a.price, p.min_down_payment_percent):
        return None
    required = round_money_up(DECIMAL.divide(DECIMAL.multiply(a.price, p.min_down_payment_percent), HUNDRED))
    return Reason(
        ReasonCode.DOWN_PAYMENT_TOO_LOW,
        f"down payment must be at least {plain(p.min_down_payment_percent)}% of the price ({fixed(required)})",
    )


def allowed_property_type(p: Program, a: Application) -> Reason | None:
    if p.property_types and a.property_type not in p.property_types:
        allowed = ", ".join(t.value for t in p.property_types)
        return Reason(ReasonCode.PROPERTY_TYPE_NOT_ALLOWED, f"property type must be one of: {allowed}")
    return None


def family_program_only(p: Program, a: Application) -> Reason | None:
    if p.family_program_only and not a.family_program:
        return Reason(ReasonCode.FAMILY_PROGRAM_REQUIRED, "available only to family program participants")
    return None


ELIGIBILITY_RULES: tuple[Rule, ...] = (min_down_payment, allowed_property_type, family_program_only)


def check_eligibility(program: Program, application: Application) -> tuple[Reason, ...]:
    """Every reason the program is unavailable for a valid application; empty means available."""
    return tuple(reason for rule in ELIGIBILITY_RULES if (reason := rule(program, application)) is not None)


def plain(value: Decimal) -> str:
    """Shortest exact form: 20.00 → "20", 15.50 → "15.5"."""
    return format(value.normalize(DECIMAL), "f")


def fixed(value: Decimal) -> str:
    """Exactly two fractional digits: 6 → "6.00"."""
    return format(round_money(value), "f")
