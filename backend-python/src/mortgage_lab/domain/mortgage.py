from collections.abc import Sequence
from dataclasses import replace
from decimal import Decimal

from .annuity import DECIMAL, annuity_payment
from .model import Application, InvalidInput, Offer, Program, PropertyType, TermsUpdate, Unavailable
from .rules import APPLICATION_CHECKS, PROGRAM_CHECKS, check_eligibility, validate


def default_programs() -> tuple[Program, ...]:
    """The fictional programs the service starts with."""
    return (
        Program("bank-a", "Bank A", Decimal(6), Decimal(20), (PropertyType.NEW_BUILDING,), family_program_only=True),
        Program("bank-b", "Bank B", Decimal(12), Decimal(30), (), family_program_only=False),
        Program("bank-c", "Bank C", Decimal(14), Decimal(15), (), family_program_only=False),
    )


def calculate(application: Application, programs: Sequence[Program]) -> list[Offer]:
    """An offer for every program. Raises InvalidInput with every rule the application violates."""
    if errors := validate(application, APPLICATION_CHECKS):
        raise InvalidInput(errors)
    loan_amount = DECIMAL.subtract(application.price, application.down_payment)
    months = application.term_years * 12
    offers = []
    for program in programs:
        reasons = check_eligibility(program, application)
        outcome = Unavailable(reasons) if reasons else annuity_payment(loan_amount, program.annual_rate, months)
        offers.append(Offer(program, loan_amount, outcome))
    return offers


def with_terms(program: Program, update: TermsUpdate) -> Program:
    """A copy of the program with the update applied. Raises InvalidInput with every rule the new terms violate."""
    updated = replace(
        program,
        annual_rate=program.annual_rate if update.annual_rate is None else update.annual_rate,
        min_down_payment_percent=(
            program.min_down_payment_percent
            if update.min_down_payment_percent is None
            else update.min_down_payment_percent
        ),
    )
    if errors := validate(updated, PROGRAM_CHECKS):
        raise InvalidInput(errors)
    return updated
