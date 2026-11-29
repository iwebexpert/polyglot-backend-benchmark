//! The wire contract: decimal strings, DTOs and their mapping to and from the domain.
//! Field names, formats and examples match the other seven backends.
use std::borrow::Cow;

use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::json;
use utoipa::openapi::RefOr;
use utoipa::openapi::schema::{ObjectBuilder, Schema, SchemaType, Type};
use utoipa::{PartialSchema, ToSchema};

use crate::domain::{
    Application, MONEY_SCALE, Offer, Outcome, Payment, Program, PropertyType, Reason, ReasonCode,
    TermsUpdate, fixed,
};

// ---------------------------------------------------------------------------
// Decimal strings. Money never travels as a JSON number: JavaScript would parse it
// into a binary float.
// ---------------------------------------------------------------------------

/// A non-negative amount sent by a client: `^\d{1,12}(\.\d{1,2})?$`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MoneyInput(pub Decimal);

/// An amount returned by the API, always with two fractional digits.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Money(pub Decimal);

/// A percentage from 0 to 99.99: `^\d{1,2}(\.\d{1,2})?$`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Percent(pub Decimal);

pub const MONEY_INPUT_PATTERN: &str = r"^\d{1,12}(\.\d{1,2})?$";
pub const MONEY_PATTERN: &str = r"^-?\d+\.\d{2}$";
pub const PERCENT_PATTERN: &str = r"^\d{1,2}(\.\d{1,2})?$";

/// Parses `^\d{1,max_integer}(\.\d{1,2})?$` (ASCII digits only) into an exact decimal.
pub fn parse_decimal(text: &str, max_integer_digits: usize) -> Option<Decimal> {
    let (integer, fraction) = text
        .split_once('.')
        .map_or((text, None), |(i, f)| (i, Some(f)));
    let digits =
        |s: &str, max: usize| (1..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(integer, max_integer_digits) || fraction.is_some_and(|f| !digits(f, 2)) {
        return None;
    }
    text.parse().ok()
}

impl MoneyInput {
    pub fn parse(text: &str) -> Option<Self> {
        parse_decimal(text, 12).map(Self)
    }
}

impl Percent {
    pub fn parse(text: &str) -> Option<Self> {
        parse_decimal(text, 2).map(Self)
    }
}

impl<'de> Deserialize<'de> for MoneyInput {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Self::parse(&text).ok_or_else(|| {
            serde::de::Error::custom(format!("expected string matching {MONEY_INPUT_PATTERN}"))
        })
    }
}

impl<'de> Deserialize<'de> for Percent {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Self::parse(&text).ok_or_else(|| {
            serde::de::Error::custom(format!("expected string matching {PERCENT_PATTERN}"))
        })
    }
}

impl Serialize for Money {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&fixed(self.0, MONEY_SCALE))
    }
}

impl Serialize for Percent {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&fixed(self.0, 2))
    }
}

/// A named string component with a pattern, a description and an example.
fn decimal_string(pattern: &str, description: &str, example: &str) -> RefOr<Schema> {
    ObjectBuilder::new()
        .schema_type(SchemaType::new(Type::String))
        .pattern(Some(pattern))
        .description(Some(description))
        .examples([json!(example)])
        .into()
}

macro_rules! component {
    ($type:ty, $name:literal, $schema:expr) => {
        impl PartialSchema for $type {
            fn schema() -> RefOr<Schema> {
                $schema
            }
        }
        impl ToSchema for $type {
            fn name() -> Cow<'static, str> {
                Cow::Borrowed($name)
            }
        }
    };
}

component!(
    MoneyInput,
    "MoneyInput",
    decimal_string(
        MONEY_INPUT_PATTERN,
        "Non-negative amount in US dollars: a decimal string with up to 12 integer and 2 fractional digits.",
        "500000.00"
    )
);
component!(
    Money,
    "Money",
    decimal_string(
        MONEY_PATTERN,
        "Amount in US dollars: a decimal string with exactly 2 fractional digits.",
        "2398.20"
    )
);
component!(
    Percent,
    "Percent",
    decimal_string(
        PERCENT_PATTERN,
        "Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.",
        "6.00"
    )
);
component!(
    PropertyType,
    "PropertyType",
    ObjectBuilder::new()
        .schema_type(SchemaType::new(Type::String))
        .enum_values(Some(PropertyType::ALL.map(PropertyType::code)))
        .description(Some(
            "`new_building` — primary market, `secondary` — resale."
        ))
        .into()
);
component!(
    ReasonCode,
    "ReasonCode",
    ObjectBuilder::new()
        .schema_type(SchemaType::new(Type::String))
        .enum_values(Some(ReasonCode::ALL.map(ReasonCode::code)))
        .description(Some(
            "Machine-readable reason why a program is unavailable."
        ))
        .into()
);

impl Serialize for PropertyType {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

impl<'de> Deserialize<'de> for PropertyType {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let code = String::deserialize(deserializer)?;
        Self::from_code(&code)
            .ok_or_else(|| serde::de::Error::custom(format!("unknown property type {code}")))
    }
}

impl Serialize for ReasonCode {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

/// A loan application.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalculateRequest {
    /// Property price. Must be greater than 0.
    pub price: MoneyInput,
    /// Down payment. Must be less than the price.
    pub down_payment: MoneyInput,
    /// Loan term in years.
    #[schema(minimum = 5, maximum = 30, examples(30))]
    pub term_years: i32,
    pub property_type: PropertyType,
    /// The borrower meets the family mortgage program conditions.
    #[schema(examples(true))]
    pub family_program: bool,
}

impl CalculateRequest {
    pub fn to_domain(&self) -> Application {
        Application {
            price: self.price.0,
            down_payment: self.down_payment.0,
            term_years: self.term_years,
            property_type: self.property_type,
            family_program: self.family_program,
        }
    }
}

/// New program terms. Fields that are not sent stay unchanged.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(min_properties = 1)]
pub struct UpdateProgramRequest {
    /// New annual interest rate, %. Must be greater than 0.
    #[schema(value_type = Percent, required = false)]
    #[serde(default)]
    pub annual_rate: Option<Percent>,
    /// New minimum down payment, % of the property price.
    #[schema(value_type = Percent, required = false)]
    #[serde(default)]
    pub min_down_payment_percent: Option<Percent>,
}

impl UpdateProgramRequest {
    pub fn to_domain(&self) -> TermsUpdate {
        TermsUpdate {
            annual_rate: self.annual_rate.map(|p| p.0),
            min_down_payment_percent: self.min_down_payment_percent.map(|p| p.0),
        }
    }
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/// A bank program with its current terms.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = Program)]
pub struct ProgramDto {
    #[schema(examples("bank-a"))]
    pub id: String,
    #[schema(examples("Bank A"))]
    pub name: String,
    /// Annual interest rate, %.
    pub annual_rate: Percent,
    /// Minimum down payment, % of the property price.
    pub min_down_payment_percent: Percent,
    /// Allowed property types; empty means any.
    pub property_types: Vec<PropertyType>,
    /// Only for borrowers who meet the family program conditions.
    pub family_program_only: bool,
}

impl From<&Program> for ProgramDto {
    fn from(p: &Program) -> Self {
        Self {
            id: p.id.clone(),
            name: p.name.clone(),
            annual_rate: Percent(p.annual_rate),
            min_down_payment_percent: Percent(p.min_down_payment_percent),
            property_types: p.property_types.clone(),
            family_program_only: p.family_program_only,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ProgramList {
    pub programs: Vec<ProgramDto>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct CalculateResponse {
    /// One offer per program, in program order.
    pub offers: Vec<OfferDto>,
}

/// The offer of one program: a payment, or the reasons it is unavailable.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = Offer)]
pub struct OfferDto {
    #[schema(examples("bank-a"))]
    pub program_id: String,
    #[schema(examples("Bank A"))]
    pub program_name: String,
    pub available: bool,
    /// Annual interest rate, %.
    pub annual_rate: Percent,
    /// Price minus down payment.
    pub loan_amount: Money,
    /// Present only when the program is available.
    #[schema(value_type = PaymentDto, required = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payment: Option<PaymentDto>,
    /// Why the program is unavailable; empty when available.
    pub reasons: Vec<ReasonDto>,
}

impl From<&Offer<'_>> for OfferDto {
    fn from(offer: &Offer<'_>) -> Self {
        let (payment, reasons) = match &offer.outcome {
            Outcome::Available(payment) => (Some(PaymentDto::from(payment)), Vec::new()),
            Outcome::Unavailable(reasons) => (None, reasons.iter().map(ReasonDto::from).collect()),
        };
        Self {
            program_id: offer.program.id.clone(),
            program_name: offer.program.name.clone(),
            available: payment.is_some(),
            annual_rate: Percent(offer.program.annual_rate),
            loan_amount: Money(offer.loan_amount),
            payment,
            reasons,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
#[schema(as = Payment)]
pub struct PaymentDto {
    /// Monthly annuity payment.
    pub monthly: Money,
    /// Sum of all payments.
    pub total: Money,
    /// Total minus loan amount.
    pub overpayment: Money,
}

impl From<&Payment> for PaymentDto {
    fn from(p: &Payment) -> Self {
        Self {
            monthly: Money(p.monthly),
            total: Money(p.total),
            overpayment: Money(p.overpayment),
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
#[schema(as = Reason)]
pub struct ReasonDto {
    pub code: ReasonCode,
    #[schema(examples("down payment must be at least 30% of the price (150000.00)"))]
    pub message: String,
}

impl From<&Reason> for ReasonDto {
    fn from(r: &Reason) -> Self {
        Self {
            code: r.code,
            message: r.message.clone(),
        }
    }
}
