from decimal import ROUND_CEILING, ROUND_HALF_UP, Context, Decimal, DivisionByZero, InvalidOperation, Overflow

from .model import MAX_TERM_YEARS, Payment

# Rounding policy, kept in one place:
#  - money is rounded once, at the end, to cents, half away from zero (ROUND_HALF_UP);
#  - non-terminating intermediate values (monthly rate, growth factor) keep 20 fractional digits;
#  - every operation runs in DECIMAL, a dedicated context of 60 significant digits (as decimal.js in
#    the NestJS backend), never in decimal's thread-local default context, which any code can change.
#    Every rounding step is an explicit quantize.
DECIMAL = Context(prec=60, rounding=ROUND_HALF_UP, traps=[InvalidOperation, DivisionByZero, Overflow])
CENTS = Decimal("0.01")
INTERMEDIATE = Decimal("1E-20")
MONTHLY_RATE_DIVISOR = Decimal(1200)  # 12 months × 100%
MAX_MONTHS = MAX_TERM_YEARS * 12
ONE = Decimal(1)


def round_money(value: Decimal) -> Decimal:
    """Cents, half away from zero: 1.665 → 1.67."""
    return value.quantize(CENTS, rounding=ROUND_HALF_UP, context=DECIMAL)


def round_money_up(value: Decimal) -> Decimal:
    """Cents, towards +infinity: 0.001 → 0.01."""
    return value.quantize(CENTS, rounding=ROUND_CEILING, context=DECIMAL)


def round_intermediate(value: Decimal) -> Decimal:
    return value.quantize(INTERMEDIATE, rounding=ROUND_HALF_UP, context=DECIMAL)


class MonthsOutOfRangeError(ValueError):
    def __init__(self, months: int) -> None:
        super().__init__(f"months must be within 1..{MAX_MONTHS}, got {months}")
        self.months = months


def annuity_payment(principal: Decimal, annual_rate_percent: Decimal, months: int) -> Payment:
    """Fixed monthly payment of an annuity loan:

        A = P × r × (1+r)^n / ((1+r)^n − 1),  where r = annual rate / 12 / 100,

    and A = P / n for a zero rate. `total` is A × n: the last-payment adjustment of a real
    repayment schedule is out of scope.
    """
    if not 1 <= months <= MAX_MONTHS:
        raise MonthsOutOfRangeError(months)
    d = DECIMAL
    count = Decimal(months)
    r = round_intermediate(d.divide(annual_rate_percent, MONTHLY_RATE_DIVISOR))
    if r.is_zero():
        monthly = round_money(d.divide(principal, count))
    else:
        growth = round_intermediate(d.power(d.add(ONE, r), months))
        monthly = round_money(d.divide(d.multiply(d.multiply(principal, r), growth), d.subtract(growth, ONE)))
    total = d.multiply(monthly, count)
    return Payment(monthly=monthly, total=total, overpayment=d.subtract(total, principal))
