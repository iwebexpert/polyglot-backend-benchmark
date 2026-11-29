//! Structural validation of a JSON body before it is bound to a Rust type.
//!
//! serde stops at the first error and would accept nothing else anyway; the contract
//! (shared with the other backends) reports every structural error at once, with its
//! location, before any business rule runs. Each request type declares its shape here,
//! next to the limits it shares with the domain.
use serde_json::{Map, Value};

use super::contract::{MONEY_INPUT_PATTERN, MoneyInput, PERCENT_PATTERN, Percent};
use super::problem::ErrorDetail;
use crate::domain::{MAX_TERM_YEARS, MIN_TERM_YEARS, PropertyType};

#[derive(Clone, Copy)]
pub enum Kind {
    MoneyInput,
    Percent,
    Integer { min: i64, max: i64 },
    Boolean,
    PropertyType,
}

pub struct Field {
    pub name: &'static str,
    pub kind: Kind,
    pub required: bool,
}

pub struct Shape {
    pub fields: &'static [Field],
    pub min_properties: usize,
}

pub const CALCULATE_REQUEST: Shape = Shape {
    fields: &[
        Field {
            name: "price",
            kind: Kind::MoneyInput,
            required: true,
        },
        Field {
            name: "downPayment",
            kind: Kind::MoneyInput,
            required: true,
        },
        Field {
            name: "termYears",
            kind: Kind::Integer {
                min: MIN_TERM_YEARS as i64,
                max: MAX_TERM_YEARS as i64,
            },
            required: true,
        },
        Field {
            name: "propertyType",
            kind: Kind::PropertyType,
            required: true,
        },
        Field {
            name: "familyProgram",
            kind: Kind::Boolean,
            required: true,
        },
    ],
    min_properties: 0,
};

pub const UPDATE_PROGRAM_REQUEST: Shape = Shape {
    fields: &[
        Field {
            name: "annualRate",
            kind: Kind::Percent,
            required: false,
        },
        Field {
            name: "minDownPaymentPercent",
            kind: Kind::Percent,
            required: false,
        },
    ],
    min_properties: 1,
};

/// Every structural error of `body` against `shape`; empty when the body can be bound.
pub fn check(body: &Value, shape: &Shape) -> Vec<ErrorDetail> {
    let Value::Object(object) = body else {
        return vec![ErrorDetail::new(
            "body",
            "expected object",
            Some(body.clone()),
        )];
    };
    let mut errors = Vec::new();
    for key in object
        .keys()
        .filter(|k| !shape.fields.iter().any(|f| f.name == k.as_str()))
    {
        errors.push(ErrorDetail::new(
            format!("body.{key}"),
            "unexpected property",
            Some(body.clone()),
        ));
    }
    for field in shape.fields {
        match object.get(field.name) {
            None if field.required => errors.push(ErrorDetail::new(
                format!("body.{}", field.name),
                "required property is missing",
                None,
            )),
            None => {}
            Some(value) => {
                if let Some(message) = kind_error(field.kind, value) {
                    errors.push(ErrorDetail::new(
                        format!("body.{}", field.name),
                        message,
                        Some(value.clone()),
                    ));
                }
            }
        }
    }
    if object.len() < shape.min_properties && errors.is_empty() {
        errors.push(ErrorDetail::new(
            "body",
            format!(
                "expected object with at least {} properties",
                shape.min_properties
            ),
            Some(Value::Object(Map::new())),
        ));
    }
    errors
}

fn kind_error(kind: Kind, value: &Value) -> Option<String> {
    match (kind, value) {
        (Kind::MoneyInput, Value::String(s)) => MoneyInput::parse(s)
            .is_none()
            .then(|| format!("expected string matching {MONEY_INPUT_PATTERN}")),
        (Kind::Percent, Value::String(s)) => Percent::parse(s)
            .is_none()
            .then(|| format!("expected string matching {PERCENT_PATTERN}")),
        (Kind::MoneyInput | Kind::Percent, _) => Some("expected string".to_owned()),
        (Kind::Integer { min, max }, Value::Number(n)) => match n.as_i64() {
            None => Some("expected integer".to_owned()),
            Some(i) if i < min => Some(format!("expected number >= {min}")),
            Some(i) if i > max => Some(format!("expected number <= {max}")),
            Some(_) => None,
        },
        (Kind::Integer { .. }, _) => Some("expected integer".to_owned()),
        (Kind::Boolean, Value::Bool(_)) => None,
        (Kind::Boolean, _) => Some("expected boolean".to_owned()),
        (Kind::PropertyType, Value::String(s)) if PropertyType::from_code(s).is_some() => None,
        (Kind::PropertyType, _) => Some(format!(
            "expected value to be one of \"{}\"",
            PropertyType::ALL.map(PropertyType::code).join(", ")
        )),
    }
}
