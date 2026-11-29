use std::fmt;

use rust_decimal::{Decimal, RoundingStrategy};

use super::model::{MAX_TERM_YEARS, Payment};

// Rounding policy, kept in one place:
//  - money is rounded once, at the end, to MONEY_SCALE digits, half away from zero;
//  - non-terminating intermediate values (monthly rate, growth factor) keep 20
//    fractional digits;
//  - rust_decimal is a 96-bit decimal with up to 28 significant digits, like .NET's
//    System.Decimal: products that do not fit are rounded at the 28th digit, an
//    error many orders of magnitude below one cent.
pub const MONEY_SCALE: u32 = 2;
const INTERMEDIATE_SCALE: u32 = 20;
const COMMERCIAL: RoundingStrategy = RoundingStrategy::MidpointAwayFromZero;
const MONTHLY_RATE_DIVISOR: Decimal = Decimal::from_parts(1200, 0, 0, false, 0); // 12 months × 100%
const MAX_MONTHS: i32 = MAX_TERM_YEARS * 12;

/// A number of months outside 1..=360.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonthsOutOfRange(pub i32);

impl fmt::Display for MonthsOutOfRange {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "months must be within 1..{MAX_MONTHS}, got {}", self.0)
    }
}

impl std::error::Error for MonthsOutOfRange {}

/// Fixed monthly payment of an annuity loan:
///
/// ```text
/// A = P × r × (1+r)^n / ((1+r)^n − 1),  where r = annual rate / 12 / 100,
/// ```
///
/// and `A = P / n` for a zero rate. `total` is `A × n`: the last-payment adjustment of a
/// real repayment schedule is out of scope.
pub fn annuity_payment(
    principal: Decimal,
    annual_rate_percent: Decimal,
    months: i32,
) -> Result<Payment, MonthsOutOfRange> {
    let Some(n) = u32::try_from(months)
        .ok()
        .filter(|m| (1..=MAX_MONTHS.unsigned_abs()).contains(m))
    else {
        return Err(MonthsOutOfRange(months));
    };
    let count = Decimal::from(n);
    let r = (annual_rate_percent / MONTHLY_RATE_DIVISOR)
        .round_dp_with_strategy(INTERMEDIATE_SCALE, COMMERCIAL);

    let monthly = if r.is_zero() {
        (principal / count).round_dp_with_strategy(MONEY_SCALE, COMMERCIAL)
    } else {
        let growth =
            pow(Decimal::ONE + r, n).round_dp_with_strategy(INTERMEDIATE_SCALE, COMMERCIAL);
        (principal * r * growth / (growth - Decimal::ONE))
            .round_dp_with_strategy(MONEY_SCALE, COMMERCIAL)
    };

    let total = monthly * count;
    Ok(Payment {
        monthly,
        total,
        overpayment: total - principal,
    })
}

/// Exponentiation by squaring. It never squares past the last bit, so for rates below
/// 100% and at most 360 months every intermediate value stays far below `Decimal::MAX`.
fn pow(mut base: Decimal, mut exponent: u32) -> Decimal {
    let mut result = Decimal::ONE;
    loop {
        if exponent & 1 == 1 {
            result *= base;
        }
        exponent >>= 1;
        if exponent == 0 {
            return result;
        }
        base *= base;
    }
}
