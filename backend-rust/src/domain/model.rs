use rust_decimal::Decimal;

pub const MIN_TERM_YEARS: i32 = 5;
pub const MAX_TERM_YEARS: i32 = 30;

/// The kind of property being bought.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PropertyType {
    NewBuilding,
    Secondary,
}

impl PropertyType {
    pub const ALL: [Self; 2] = [Self::NewBuilding, Self::Secondary];

    /// The wire name, also used in messages.
    pub const fn code(self) -> &'static str {
        match self {
            Self::NewBuilding => "new_building",
            Self::Secondary => "secondary",
        }
    }

    pub fn from_code(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.code() == code)
    }
}

/// Why a program is unavailable. Clients branch on codes; messages are for people.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReasonCode {
    DownPaymentTooLow,
    PropertyTypeNotAllowed,
    FamilyProgramRequired,
}

impl ReasonCode {
    pub const ALL: [Self; 3] = [
        Self::DownPaymentTooLow,
        Self::PropertyTypeNotAllowed,
        Self::FamilyProgramRequired,
    ];

    pub const fn code(self) -> &'static str {
        match self {
            Self::DownPaymentTooLow => "down_payment_too_low",
            Self::PropertyTypeNotAllowed => "property_type_not_allowed",
            Self::FamilyProgramRequired => "family_program_required",
        }
    }
}

/// What a borrower submits to get offers.
#[derive(Debug, Clone, PartialEq)]
pub struct Application {
    pub price: Decimal,
    pub down_payment: Decimal,
    pub term_years: i32,
    pub property_type: PropertyType, // a closed enum: an unknown value cannot get this far
    pub family_program: bool,        // the borrower meets the family mortgage program conditions
}

/// A bank mortgage program. Percent values are plain numbers: 6 means 6%.
#[derive(Debug, Clone, PartialEq)]
pub struct Program {
    pub id: String,
    pub name: String,
    pub annual_rate: Decimal,
    pub min_down_payment_percent: Decimal,
    pub property_types: Vec<PropertyType>, // allowed property types; empty means any
    pub family_program_only: bool,
}

/// Program terms to change; `None` fields stay as they are.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TermsUpdate {
    pub annual_rate: Option<Decimal>,
    pub min_down_payment_percent: Option<Decimal>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Payment {
    pub monthly: Decimal,     // fixed monthly payment
    pub total: Decimal,       // monthly × number of months
    pub overpayment: Decimal, // total − principal
}

#[derive(Debug, Clone, PartialEq)]
pub struct Reason {
    pub code: ReasonCode,
    pub message: String,
}

/// The outcome of matching an application against one program.
#[derive(Debug, Clone, PartialEq)]
pub struct Offer<'a> {
    pub program: &'a Program,
    pub loan_amount: Decimal,
    pub outcome: Outcome,
}

/// Either a payment or every reason the program cannot be offered: never both, never neither.
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Available(Payment),
    Unavailable(Vec<Reason>),
}

/// A rule an input violates: the field, a message for people and the offending value.
#[derive(Debug, Clone, PartialEq)]
pub struct FieldError {
    pub field: &'static str,
    pub message: String,
    pub value: FieldValue,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum FieldValue {
    Decimal(Decimal),
    Integer(i32),
}

impl FieldError {
    pub fn new(field: &'static str, message: impl Into<String>, value: FieldValue) -> Self {
        Self {
            field,
            message: message.into(),
            value,
        }
    }
}
