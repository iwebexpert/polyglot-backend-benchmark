"""The mortgage domain: plain Python types and functions on the standard library's `decimal`.

Nothing here knows about HTTP, JSON, FastAPI or Pydantic.
"""

from .annuity import DECIMAL, MonthsOutOfRangeError, annuity_payment, round_money
from .model import (
    MAX_TERM_YEARS,
    MIN_TERM_YEARS,
    Application,
    FieldError,
    InvalidInput,
    Offer,
    Payment,
    Program,
    PropertyType,
    Reason,
    ReasonCode,
    TermsUpdate,
    Unavailable,
)
from .mortgage import calculate, default_programs, with_terms
from .rules import (
    APPLICATION_CHECKS,
    ELIGIBILITY_RULES,
    PROGRAM_CHECKS,
    Check,
    Rule,
    allowed_property_type,
    check_eligibility,
    family_program_only,
    fixed,
    min_down_payment,
    plain,
    validate,
)

__all__ = [
    "APPLICATION_CHECKS",
    "DECIMAL",
    "ELIGIBILITY_RULES",
    "MAX_TERM_YEARS",
    "MIN_TERM_YEARS",
    "PROGRAM_CHECKS",
    "Application",
    "Check",
    "FieldError",
    "InvalidInput",
    "MonthsOutOfRangeError",
    "Offer",
    "Payment",
    "Program",
    "PropertyType",
    "Reason",
    "ReasonCode",
    "Rule",
    "TermsUpdate",
    "Unavailable",
    "allowed_property_type",
    "annuity_payment",
    "calculate",
    "check_eligibility",
    "default_programs",
    "family_program_only",
    "fixed",
    "min_down_payment",
    "plain",
    "round_money",
    "validate",
    "with_terms",
]
