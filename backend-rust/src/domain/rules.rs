use rust_decimal::{Decimal, RoundingStrategy};

use super::annuity::MONEY_SCALE;
use super::model::{
    Application, FieldError, FieldValue, MAX_TERM_YEARS, MIN_TERM_YEARS, Program, Reason,
    ReasonCode,
};

const HUNDRED: Decimal = Decimal::ONE_HUNDRED;

// ---------------------------------------------------------------------------
// Input validation: the input itself is wrong, the request must be rejected.
// ---------------------------------------------------------------------------

/// One validation rule. Returns `None` when the value passes.
pub type Check<T> = fn(&T) -> Option<FieldError>;

/// Runs all checks and reports every violation at once.
pub fn validate<T>(value: &T, checks: &[Check<T>]) -> Result<(), Vec<FieldError>> {
    let errors: Vec<FieldError> = checks.iter().filter_map(|check| check(value)).collect();
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

pub fn price_positive(a: &Application) -> Option<FieldError> {
    (a.price <= Decimal::ZERO).then(|| {
        FieldError::new(
            "price",
            "must be greater than 0",
            FieldValue::Decimal(a.price),
        )
    })
}

pub fn down_payment_not_negative(a: &Application) -> Option<FieldError> {
    (a.down_payment < Decimal::ZERO).then(|| {
        FieldError::new(
            "downPayment",
            "must not be negative",
            FieldValue::Decimal(a.down_payment),
        )
    })
}

pub fn down_payment_below_price(a: &Application) -> Option<FieldError> {
    (a.down_payment >= a.price).then(|| {
        FieldError::new(
            "downPayment",
            "must be less than the property price",
            FieldValue::Decimal(a.down_payment),
        )
    })
}

pub fn term_within_limits(a: &Application) -> Option<FieldError> {
    (!(MIN_TERM_YEARS..=MAX_TERM_YEARS).contains(&a.term_years)).then(|| {
        FieldError::new(
            "termYears",
            format!("must be within {MIN_TERM_YEARS}..{MAX_TERM_YEARS} years"),
            FieldValue::Integer(a.term_years),
        )
    })
}

pub const APPLICATION_CHECKS: [Check<Application>; 4] = [
    price_positive,
    down_payment_not_negative,
    down_payment_below_price,
    term_within_limits,
];

pub fn annual_rate_in_range(p: &Program) -> Option<FieldError> {
    (p.annual_rate <= Decimal::ZERO || p.annual_rate >= HUNDRED).then(|| {
        FieldError::new(
            "annualRate",
            "must be greater than 0 and less than 100",
            FieldValue::Decimal(p.annual_rate),
        )
    })
}

pub fn min_down_payment_in_range(p: &Program) -> Option<FieldError> {
    (p.min_down_payment_percent < Decimal::ZERO || p.min_down_payment_percent >= HUNDRED).then(
        || {
            FieldError::new(
                "minDownPaymentPercent",
                "must be at least 0 and less than 100",
                FieldValue::Decimal(p.min_down_payment_percent),
            )
        },
    )
}

pub const PROGRAM_CHECKS: [Check<Program>; 2] = [annual_rate_in_range, min_down_payment_in_range];

// ---------------------------------------------------------------------------
// Eligibility: the input is valid, but a particular program cannot be offered.
// ---------------------------------------------------------------------------

/// One eligibility condition. Returns `None` when the condition holds.
pub type Rule = fn(&Program, &Application) -> Option<Reason>;

pub fn min_down_payment(p: &Program, a: &Application) -> Option<Reason> {
    // down_payment / price >= min / 100, rewritten without division to stay exact.
    if a.down_payment * HUNDRED >= a.price * p.min_down_payment_percent {
        return None;
    }
    let required = (a.price * p.min_down_payment_percent / HUNDRED)
        .round_dp_with_strategy(MONEY_SCALE, RoundingStrategy::ToPositiveInfinity);
    Some(Reason {
        code: ReasonCode::DownPaymentTooLow,
        message: format!(
            "down payment must be at least {}% of the price ({})",
            plain(p.min_down_payment_percent),
            fixed(required, MONEY_SCALE)
        ),
    })
}

pub fn allowed_property_type(p: &Program, a: &Application) -> Option<Reason> {
    (!p.property_types.is_empty() && !p.property_types.contains(&a.property_type)).then(|| Reason {
        code: ReasonCode::PropertyTypeNotAllowed,
        message: format!(
            "property type must be one of: {}",
            p.property_types
                .iter()
                .map(|t| t.code())
                .collect::<Vec<_>>()
                .join(", ")
        ),
    })
}

pub fn family_program_only(p: &Program, a: &Application) -> Option<Reason> {
    (p.family_program_only && !a.family_program).then(|| Reason {
        code: ReasonCode::FamilyProgramRequired,
        message: "available only to family program participants".to_owned(),
    })
}

pub const ELIGIBILITY_RULES: [Rule; 3] =
    [min_down_payment, allowed_property_type, family_program_only];

/// Every reason the program is unavailable for a valid application; empty means available.
pub fn check_eligibility(program: &Program, application: &Application) -> Vec<Reason> {
    ELIGIBILITY_RULES
        .iter()
        .filter_map(|rule| rule(program, application))
        .collect()
}

/// Shortest exact form: 20.00 → "20", 15.50 → "15.5".
pub fn plain(value: Decimal) -> String {
    value.normalize().to_string()
}

/// Exactly `scale` fractional digits: 6 → "6.00".
pub fn fixed(value: Decimal, scale: u32) -> String {
    let mut v = value.round_dp_with_strategy(scale, RoundingStrategy::MidpointAwayFromZero);
    v.rescale(scale);
    v.to_string()
}
