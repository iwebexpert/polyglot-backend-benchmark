//! Domain tests. Expected payments come from an independent implementation (Python
//! `decimal`, 60 significant digits, `ROUND_HALF_UP`), not from this code.
use mortgage_lab::domain::*;
use rstest::rstest;
use rust_decimal::Decimal;

fn dec(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn valid() -> Application {
    Application {
        price: dec("10000000"),
        down_payment: dec("2000000"),
        term_years: 20,
        property_type: PropertyType::NewBuilding,
        family_program: true,
    }
}

fn program() -> Program {
    Program {
        id: "p".into(),
        name: "P".into(),
        annual_rate: dec("6"),
        min_down_payment_percent: dec("20"),
        property_types: vec![PropertyType::NewBuilding],
        family_program_only: true,
    }
}

#[rstest]
#[case::textbook_100k_at_6_percent_for_30y("100000", "6", 360, "599.55", "215838.00", "115838.00")]
#[case::eight_million_at_6_percent_for_20y(
    "8000000",
    "6",
    240,
    "57314.48",
    "13755475.20",
    "5755475.20"
)]
#[case::non_terminating_14_percent("8000000", "14", 240, "99481.66", "23875598.40", "15875598.40")]
#[case::seven_million_at_12_percent_for_30y(
    "7000000",
    "12",
    360,
    "72002.88",
    "25921036.80",
    "18921036.80"
)]
#[case::rounds_up_from_xx5066("4250000", "14", 60, "98890.07", "5933404.20", "1683404.20")]
#[case::tiny_rate("1000000", "0.01", 12, "83337.85", "1000054.20", "54.20")]
#[case::zero_rate("1200000", "0", 120, "10000.00", "1200000.00", "0.00")]
// 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding would give 1.66).
#[case::exact_tie_rounds_away_from_zero("99.90", "0", 60, "1.67", "100.20", "0.30")]
fn calculates_reference_payments(
    #[case] principal: &str,
    #[case] rate: &str,
    #[case] months: i32,
    #[case] monthly: &str,
    #[case] total: &str,
    #[case] overpayment: &str,
) {
    let p = annuity_payment(dec(principal), dec(rate), months).unwrap();
    assert_eq!(
        [
            fixed(p.monthly, 2),
            fixed(p.total, 2),
            fixed(p.overpayment, 2)
        ],
        [monthly, total, overpayment]
    );
}

#[rstest]
fn rejects_invalid_months(#[values(0, -1, MAX_TERM_YEARS * 12 + 1)] months: i32) {
    assert_eq!(
        annuity_payment(dec("100000"), dec("6"), months),
        Err(MonthsOutOfRange(months))
    );
}

#[rstest]
#[case::valid(valid(), &[])]
#[case::zero_down_payment(Application { down_payment: dec("0"), ..valid() }, &[])]
#[case::down_payment_one_cent_below_price(Application { down_payment: dec("9999999.99"), ..valid() }, &[])]
#[case::term_at_lower_bound(Application { term_years: MIN_TERM_YEARS, ..valid() }, &[])]
#[case::term_at_upper_bound(Application { term_years: MAX_TERM_YEARS, ..valid() }, &[])]
#[case::term_below_lower_bound(Application { term_years: MIN_TERM_YEARS - 1, ..valid() }, &["termYears"])]
#[case::term_above_upper_bound(Application { term_years: MAX_TERM_YEARS + 1, ..valid() }, &["termYears"])]
#[case::negative_down_payment(Application { down_payment: dec("-0.01"), ..valid() }, &["downPayment"])]
#[case::down_payment_equal_to_price(Application { down_payment: dec("10000000"), ..valid() }, &["downPayment"])]
// Price 0 also makes the down payment not less than the price: both are reported.
#[case::zero_price(Application { price: dec("0"), ..valid() }, &["price", "downPayment"])]
#[case::every_violation_is_reported(Application { price: dec("-1"), down_payment: dec("-2"), term_years: 0, ..valid() }, &["price", "downPayment", "termYears"])]
fn validates_applications(#[case] application: Application, #[case] expected: &[&str]) {
    let fields: Vec<&str> = calculate(&application, &[])
        .err()
        .unwrap_or_default()
        .iter()
        .map(|e| e.field)
        .collect();
    assert_eq!(fields, expected);
}

#[rstest]
#[case::down_payment_exactly_at_minimum(min_down_payment, program(), valid(), None)]
#[case::down_payment_one_cent_below_minimum(min_down_payment, program(), Application { down_payment: dec("1999999.99"), ..valid() }, Some(ReasonCode::DownPaymentTooLow))]
#[case::fractional_minimum_just_enough(
    min_down_payment,
    Program { min_down_payment_percent: dec("15.5"), ..program() },
    Application { price: dec("1234567.89"), down_payment: dec("191358.03"), ..valid() },
    None
)]
#[case::fractional_minimum_one_cent_short(
    min_down_payment,
    Program { min_down_payment_percent: dec("15.5"), ..program() },
    Application { price: dec("1234567.89"), down_payment: dec("191358.02"), ..valid() },
    Some(ReasonCode::DownPaymentTooLow)
)]
#[case::allowed_property_type(allowed_property_type, program(), valid(), None)]
#[case::disallowed_property_type(allowed_property_type, program(), Application { property_type: PropertyType::Secondary, ..valid() }, Some(ReasonCode::PropertyTypeNotAllowed))]
#[case::empty_list_allows_any_type(allowed_property_type, Program { property_types: vec![], ..program() }, Application { property_type: PropertyType::Secondary, ..valid() }, None)]
#[case::family_program_met(family_program_only, program(), valid(), None)]
#[case::family_program_not_met(family_program_only, program(), Application { family_program: false, ..valid() }, Some(ReasonCode::FamilyProgramRequired))]
#[case::family_program_not_required(family_program_only, Program { family_program_only: false, ..program() }, Application { family_program: false, ..valid() }, None)]
fn checks_one_condition(
    #[case] rule: Rule,
    #[case] program: Program,
    #[case] application: Application,
    #[case] expected: Option<ReasonCode>,
) {
    assert_eq!(rule(&program, &application).map(|r| r.code), expected);
}

#[test]
fn reports_every_reason() {
    let application = Application {
        down_payment: dec("1000000"),
        property_type: PropertyType::Secondary,
        family_program: false,
        ..valid()
    };
    let codes: Vec<ReasonCode> = check_eligibility(&default_programs()[0], &application)
        .iter()
        .map(|r| r.code)
        .collect();
    assert_eq!(
        codes,
        [
            ReasonCode::DownPaymentTooLow,
            ReasonCode::PropertyTypeNotAllowed,
            ReasonCode::FamilyProgramRequired
        ]
    );
}

#[test]
fn explains_the_required_down_payment() {
    let program = Program {
        min_down_payment_percent: dec("30"),
        ..program()
    };
    let reason = min_down_payment(
        &program,
        &Application {
            down_payment: dec("1000000"),
            ..valid()
        },
    )
    .unwrap();
    assert_eq!(
        reason.message,
        "down payment must be at least 30% of the price (3000000.00)"
    );
}

#[test]
fn builds_an_offer_per_program() {
    let programs = default_programs();
    let offers = calculate(&valid(), &programs).unwrap();
    let summary: Vec<String> = offers
        .iter()
        .map(|offer| match &offer.outcome {
            Outcome::Available(payment) => format!(
                "{} {} {}",
                offer.program.id, offer.loan_amount, payment.monthly
            ),
            Outcome::Unavailable(reasons) => format!(
                "{} {} {:?}",
                offer.program.id,
                offer.loan_amount,
                reasons.iter().map(|r| r.code).collect::<Vec<_>>()
            ),
        })
        .collect();
    // 10M price, 2M (20%) down: bank-b needs 30%.
    assert_eq!(
        summary,
        [
            "bank-a 8000000 57314.48",
            "bank-b 8000000 [DownPaymentTooLow]",
            "bank-c 8000000 99481.66"
        ]
    );
}

#[test]
fn applies_valid_terms_without_touching_the_original() {
    let original = &default_programs()[0];
    let updated = original
        .with_terms(&TermsUpdate {
            annual_rate: Some(dec("5.5")),
            ..TermsUpdate::default()
        })
        .unwrap();
    assert_eq!(
        [
            plain(updated.annual_rate),
            plain(updated.min_down_payment_percent),
            plain(original.annual_rate)
        ],
        ["5.5", "20", "6"]
    );
}

#[test]
fn rejects_invalid_terms() {
    let errors = default_programs()[0]
        .with_terms(&TermsUpdate {
            annual_rate: Some(dec("0")),
            min_down_payment_percent: Some(dec("100")),
        })
        .unwrap_err();
    assert_eq!(
        errors.iter().map(|e| e.field).collect::<Vec<_>>(),
        ["annualRate", "minDownPaymentPercent"]
    );
}
