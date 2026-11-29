//! RFC 9457 problem details, in the same shape as the other backends (Huma's):
//! `{status, title, detail, errors: [{location, message, value}]}`.
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde_json::Value;
use utoipa::ToSchema;

use crate::domain::{FieldError, FieldValue, plain};

#[derive(Debug, Serialize, ToSchema)]
pub struct ErrorModel {
    /// HTTP status code
    pub status: u16,
    /// A short, human-readable summary of the problem type.
    pub title: String,
    /// A human-readable explanation specific to this occurrence of the problem.
    pub detail: String,
    /// Individual errors, for validation failures
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[schema(required = false)]
    pub errors: Vec<ErrorDetail>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ErrorDetail {
    /// Where the error occurred, e.g. 'body.downPayment' or 'path.id'
    pub location: String,
    /// Error message text
    pub message: String,
    /// The value at the given location
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Object, required = false)]
    pub value: Option<Value>,
}

impl ErrorDetail {
    pub fn new(
        location: impl Into<String>,
        message: impl Into<String>,
        value: Option<Value>,
    ) -> Self {
        Self {
            location: location.into(),
            message: message.into(),
            value,
        }
    }
}

#[derive(Debug)]
pub struct Problem(pub StatusCode, pub ErrorModel);

impl Problem {
    fn new(status: StatusCode, detail: impl Into<String>, errors: Vec<ErrorDetail>) -> Self {
        // RFC 9110 renamed 422 "Unprocessable Content"; every backend here still says "Entity".
        let title = if status == StatusCode::UNPROCESSABLE_ENTITY {
            "Unprocessable Entity"
        } else {
            status.canonical_reason().unwrap_or("Error")
        };
        Self(
            status,
            ErrorModel {
                status: status.as_u16(),
                title: title.to_owned(),
                detail: detail.into(),
                errors,
            },
        )
    }

    pub fn validation(errors: Vec<ErrorDetail>) -> Self {
        Self::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "validation failed",
            errors,
        )
    }

    pub fn not_found(detail: &str) -> Self {
        Self::new(StatusCode::NOT_FOUND, detail, Vec::new())
    }

    pub fn bad_request(detail: impl Into<String>, errors: Vec<ErrorDetail>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, detail, errors)
    }

    /// Business-rule violations of the domain, located in the request body.
    pub fn from_domain(errors: &[FieldError]) -> Self {
        Self::validation(
            errors
                .iter()
                .map(|e| {
                    let value = match e.value {
                        FieldValue::Decimal(d) => Value::String(plain(d)),
                        FieldValue::Integer(i) => Value::from(i),
                    };
                    ErrorDetail::new(format!("body.{}", e.field), e.message.clone(), Some(value))
                })
                .collect(),
        )
    }
}

impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        let body = serde_json::to_vec(&self.1).expect("an error model always serializes");
        (
            self.0,
            [(header::CONTENT_TYPE, "application/problem+json")],
            body,
        )
            .into_response()
    }
}
