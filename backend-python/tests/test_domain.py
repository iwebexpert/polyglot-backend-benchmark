"""Domain tests. Expected payments come from an independent computation (the documented rounding policy in
exact rational arithmetic with `fractions.Fraction`; the same values as in the other backends), not from this code."""

from dataclasses import replace
from decimal import Decimal

import pytest

from mortgage_lab.domain import (
    MAX_TERM_YEARS,
    MIN_TERM_YEARS,
    Application,
    InvalidInput,
    MonthsOutOfRangeError,
    Payment,
    Program,
    PropertyType,
    ReasonCode,
    Rule,
    TermsUpdate,
    Unavailable,
    allowed_property_type,
    annuity_payment,
    calculate,
    check_eligibility,
    default_programs,
    family_program_only,
    fixed,
    min_down_payment,
    plain,
    with_terms,
)

D = Decimal
VALID = Application(
    price=D("10000000"),
    down_payment=D("2000000"),
    term_years=20,
    property_type=PropertyType.NEW_BUILDING,
    family_program=True,
)
PROGRAM = Program(
    id="p",
    name="P",
    annual_rate=D("6"),
    min_down_payment_percent=D("20"),
    property_types=(PropertyType.NEW_BUILDING,),
    family_program_only=True,
)


@pytest.mark.parametrize(
    ("principal", "rate", "months", "expected"),
    [
        pytest.param("100000", "6", 360, ("599.55", "215838.00", "115838.00"), id="textbook_100k_at_6_percent_for_30y"),
        pytest.param("8000000", "6", 240, ("57314.48", "13755475.20", "5755475.20"), id="eight_million_at_6_for_20y"),
        pytest.param("8000000", "14", 240, ("99481.66", "23875598.40", "15875598.40"), id="non_terminating_14_percent"),
        pytest.param(
            "7000000", "12", 360, ("72002.88", "25921036.80", "18921036.80"), id="seven_million_at_12_for_30y"
        ),
        pytest.param("4250000", "14", 60, ("98890.07", "5933404.20", "1683404.20"), id="rounds_up_from_xx5066"),
        pytest.param("1000000", "0.01", 12, ("83337.85", "1000054.20", "54.20"), id="tiny_rate"),
        pytest.param("1200000", "0", 120, ("10000.00", "1200000.00", "0.00"), id="zero_rate"),
        # 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding would give 1.66).
        pytest.param("99.90", "0", 60, ("1.67", "100.20", "0.30"), id="exact_tie_rounds_away_from_zero"),
    ],
)
def test_calculates_reference_payments(principal: str, rate: str, months: int, expected: tuple[str, str, str]) -> None:
    p = annuity_payment(D(principal), D(rate), months)
    assert (fixed(p.monthly), fixed(p.total), fixed(p.overpayment)) == expected


@pytest.mark.parametrize("months", [0, -1, MAX_TERM_YEARS * 12 + 1])
def test_rejects_invalid_months(months: int) -> None:
    with pytest.raises(MonthsOutOfRangeError) as error:
        annuity_payment(D("100000"), D("6"), months)
    assert error.value.months == months


def invalid_fields(application: Application) -> list[str]:
    try:
        calculate(application, [])
    except InvalidInput as e:
        return [error.field for error in e.errors]
    return []


@pytest.mark.parametrize(
    ("application", "expected"),
    [
        pytest.param(VALID, [], id="valid"),
        pytest.param(replace(VALID, down_payment=D("0")), [], id="zero_down_payment"),
        pytest.param(replace(VALID, down_payment=D("9999999.99")), [], id="down_payment_one_cent_below_price"),
        pytest.param(replace(VALID, term_years=MIN_TERM_YEARS), [], id="term_at_lower_bound"),
        pytest.param(replace(VALID, term_years=MAX_TERM_YEARS), [], id="term_at_upper_bound"),
        pytest.param(replace(VALID, term_years=MIN_TERM_YEARS - 1), ["termYears"], id="term_below_lower_bound"),
        pytest.param(replace(VALID, term_years=MAX_TERM_YEARS + 1), ["termYears"], id="term_above_upper_bound"),
        pytest.param(replace(VALID, down_payment=D("-0.01")), ["downPayment"], id="negative_down_payment"),
        pytest.param(replace(VALID, down_payment=D("10000000")), ["downPayment"], id="down_payment_equal_to_price"),
        # Price 0 also makes the down payment not less than the price: both are reported.
        pytest.param(replace(VALID, price=D("0")), ["price", "downPayment"], id="zero_price"),
        pytest.param(
            replace(VALID, price=D("-1"), down_payment=D("-2"), term_years=0),
            ["price", "downPayment", "termYears"],
            id="every_violation_is_reported",
        ),
    ],
)
def test_validates_applications(application: Application, expected: list[str]) -> None:
    assert invalid_fields(application) == expected


@pytest.mark.parametrize(
    ("rule", "program", "application", "expected"),
    [
        pytest.param(min_down_payment, PROGRAM, VALID, None, id="down_payment_exactly_at_minimum"),
        pytest.param(
            min_down_payment,
            PROGRAM,
            replace(VALID, down_payment=D("1999999.99")),
            ReasonCode.DOWN_PAYMENT_TOO_LOW,
            id="down_payment_one_cent_below_minimum",
        ),
        pytest.param(
            min_down_payment,
            replace(PROGRAM, min_down_payment_percent=D("15.5")),
            replace(VALID, price=D("1234567.89"), down_payment=D("191358.03")),
            None,
            id="fractional_minimum_just_enough",
        ),
        pytest.param(
            min_down_payment,
            replace(PROGRAM, min_down_payment_percent=D("15.5")),
            replace(VALID, price=D("1234567.89"), down_payment=D("191358.02")),
            ReasonCode.DOWN_PAYMENT_TOO_LOW,
            id="fractional_minimum_one_cent_short",
        ),
        pytest.param(allowed_property_type, PROGRAM, VALID, None, id="allowed_property_type"),
        pytest.param(
            allowed_property_type,
            PROGRAM,
            replace(VALID, property_type=PropertyType.SECONDARY),
            ReasonCode.PROPERTY_TYPE_NOT_ALLOWED,
            id="disallowed_property_type",
        ),
        pytest.param(
            allowed_property_type,
            replace(PROGRAM, property_types=()),
            replace(VALID, property_type=PropertyType.SECONDARY),
            None,
            id="empty_list_allows_any_type",
        ),
        pytest.param(family_program_only, PROGRAM, VALID, None, id="family_program_met"),
        pytest.param(
            family_program_only,
            PROGRAM,
            replace(VALID, family_program=False),
            ReasonCode.FAMILY_PROGRAM_REQUIRED,
            id="family_program_not_met",
        ),
        pytest.param(
            family_program_only,
            replace(PROGRAM, family_program_only=False),
            replace(VALID, family_program=False),
            None,
            id="family_program_not_required",
        ),
    ],
)
def test_checks_one_condition(
    rule: Rule, program: Program, application: Application, expected: ReasonCode | None
) -> None:
    reason = rule(program, application)
    assert (reason.code if reason else None) == expected


def test_reports_every_reason() -> None:
    application = replace(VALID, down_payment=D("1000000"), property_type=PropertyType.SECONDARY, family_program=False)
    assert [r.code for r in check_eligibility(default_programs()[0], application)] == [
        ReasonCode.DOWN_PAYMENT_TOO_LOW,
        ReasonCode.PROPERTY_TYPE_NOT_ALLOWED,
        ReasonCode.FAMILY_PROGRAM_REQUIRED,
    ]


def test_explains_the_required_down_payment() -> None:
    reason = min_down_payment(
        replace(PROGRAM, min_down_payment_percent=D("30")), replace(VALID, down_payment=D("1000000"))
    )
    assert reason is not None
    assert reason.message == "down payment must be at least 30% of the price (3000000.00)"


def test_rounds_the_required_down_payment_up() -> None:
    # 15.5% of 1234567.89 is 191358.02295: the minimum is the next cent up.
    program = replace(PROGRAM, min_down_payment_percent=D("15.50"))
    reason = min_down_payment(program, replace(VALID, price=D("1234567.89"), down_payment=D("0")))
    assert reason is not None
    assert reason.message == "down payment must be at least 15.5% of the price (191358.03)"


def test_builds_an_offer_per_program() -> None:
    def summary(offer_outcome: Payment | Unavailable) -> str:
        match offer_outcome:
            case Payment(monthly=monthly):
                return fixed(monthly)
            case Unavailable(reasons):
                return str([r.code.value for r in reasons])

    offers = calculate(VALID, default_programs())
    # 10M price, 2M (20%) down: bank-b needs 30%.
    assert [f"{o.program.id} {plain(o.loan_amount)} {summary(o.outcome)}" for o in offers] == [
        "bank-a 8000000 57314.48",
        "bank-b 8000000 ['down_payment_too_low']",
        "bank-c 8000000 99481.66",
    ]


def test_applies_valid_terms_without_touching_the_original() -> None:
    original = default_programs()[0]
    updated = with_terms(original, TermsUpdate(annual_rate=D("5.5")))
    assert [plain(updated.annual_rate), plain(updated.min_down_payment_percent), plain(original.annual_rate)] == [
        "5.5",
        "20",
        "6",
    ]


def test_rejects_invalid_terms() -> None:
    with pytest.raises(InvalidInput) as error:
        with_terms(default_programs()[0], TermsUpdate(annual_rate=D("0"), min_down_payment_percent=D("100")))
    assert [e.field for e in error.value.errors] == ["annualRate", "minDownPaymentPercent"]


@pytest.mark.parametrize(
    ("value", "expected"),
    [("20.00", "20"), ("15.50", "15.5"), ("0.00", "0"), ("100000000000", "100000000000"), ("0.05", "0.05")],
)
def test_formats_decimals_in_their_shortest_exact_form(value: str, expected: str) -> None:
    assert plain(D(value)) == expected
