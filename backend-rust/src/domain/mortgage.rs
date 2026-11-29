use rust_decimal::Decimal;

use super::annuity::annuity_payment;
use super::model::{Application, FieldError, Offer, Outcome, Program, PropertyType, TermsUpdate};
use super::rules::{APPLICATION_CHECKS, PROGRAM_CHECKS, check_eligibility, validate};

/// The fictional programs the service starts with.
pub fn default_programs() -> Vec<Program> {
    let program = |id: &str,
                   name: &str,
                   rate: i64,
                   min_down: i64,
                   property_types: Vec<PropertyType>,
                   family_program_only| Program {
        id: id.to_owned(),
        name: name.to_owned(),
        annual_rate: Decimal::new(rate, 0),
        min_down_payment_percent: Decimal::new(min_down, 0),
        property_types,
        family_program_only,
    };
    vec![
        program(
            "bank-a",
            "Bank A",
            6,
            20,
            vec![PropertyType::NewBuilding],
            true,
        ),
        program("bank-b", "Bank B", 12, 30, vec![], false),
        program("bank-c", "Bank C", 14, 15, vec![], false),
    ]
}

/// An offer for every program, or every rule the application violates.
pub fn calculate<'a>(
    application: &Application,
    programs: &'a [Program],
) -> Result<Vec<Offer<'a>>, Vec<FieldError>> {
    validate(application, &APPLICATION_CHECKS)?;
    let loan_amount = application.price - application.down_payment;
    let months = application.term_years * 12;
    Ok(programs
        .iter()
        .map(|program| {
            let reasons = check_eligibility(program, application);
            let outcome = if reasons.is_empty() {
                Outcome::Available(
                    annuity_payment(loan_amount, program.annual_rate, months)
                        .expect("the term was validated"),
                )
            } else {
                Outcome::Unavailable(reasons)
            };
            Offer {
                program,
                loan_amount,
                outcome,
            }
        })
        .collect())
}

impl Program {
    /// A copy with the update applied, or every rule the new terms violate.
    pub fn with_terms(&self, update: &TermsUpdate) -> Result<Program, Vec<FieldError>> {
        let program = Program {
            annual_rate: update.annual_rate.unwrap_or(self.annual_rate),
            min_down_payment_percent: update
                .min_down_payment_percent
                .unwrap_or(self.min_down_payment_percent),
            ..self.clone()
        };
        validate(&program, &PROGRAM_CHECKS).map(|()| program)
    }
}
