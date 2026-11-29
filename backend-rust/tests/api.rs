//! API tests: the router is called in-process (no network), as `MockMvc` or
//! `WebApplicationFactory` do in the other backends.
use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use http_body_util::BodyExt;
use mortgage_lab::api;
use mortgage_lab::store::ProgramStore;
use rstest::rstest;
use serde_json::{Value, json};
use tower::ServiceExt;

const VALID: &str = r#"{"price":"10000000","downPayment":"2000000","termYears":20,"propertyType":"new_building","familyProgram":true}"#;

struct Answer {
    status: StatusCode,
    content_type: String,
    body: Value,
    text: String,
}

async fn send(app: &axum::Router, method: &str, path: &str, body: Option<&str>) -> Answer {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body.map_or_else(Body::empty, |b| Body::from(b.to_owned())))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .map_or_else(String::new, |v| v.to_str().unwrap().to_owned());
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Answer {
        status,
        content_type,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        text,
    }
}

fn app() -> axum::Router {
    api::router(Arc::new(ProgramStore::default()))
}

/// The valid request with some fields replaced; a null value removes the field.
fn with(changes: &Value) -> String {
    let mut request: Value = serde_json::from_str(VALID).unwrap();
    for (key, value) in changes.as_object().unwrap() {
        if value.is_null() {
            request.as_object_mut().unwrap().remove(key);
        } else {
            request[key] = value.clone();
        }
    }
    request.to_string()
}

/// Asserts a 422 problem response and returns its sorted error locations.
fn error_locations(answer: &Answer) -> Vec<String> {
    assert_eq!(
        answer.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{}",
        answer.text
    );
    assert_eq!(answer.content_type, "application/problem+json");
    let mut locations: Vec<String> = answer.body["errors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["location"].as_str().unwrap().to_owned())
        .collect();
    locations.sort();
    locations
}

#[tokio::test]
async fn lists_programs() {
    let answer = send(&app(), "GET", "/api/programs", None).await;
    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(
        answer.body,
        json!({"programs": [
            {"id": "bank-a", "name": "Bank A", "annualRate": "6.00", "minDownPaymentPercent": "20.00", "propertyTypes": ["new_building"], "familyProgramOnly": true},
            {"id": "bank-b", "name": "Bank B", "annualRate": "12.00", "minDownPaymentPercent": "30.00", "propertyTypes": [], "familyProgramOnly": false},
            {"id": "bank-c", "name": "Bank C", "annualRate": "14.00", "minDownPaymentPercent": "15.00", "propertyTypes": [], "familyProgramOnly": false}
        ]})
    );
}

#[tokio::test]
async fn calculates_offers() {
    let answer = send(&app(), "POST", "/api/calculate", Some(VALID)).await;
    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(
        answer.body,
        json!({"offers": [
            {"programId": "bank-a", "programName": "Bank A", "available": true, "annualRate": "6.00", "loanAmount": "8000000.00", "reasons": [],
             "payment": {"monthly": "57314.48", "total": "13755475.20", "overpayment": "5755475.20"}},
            {"programId": "bank-b", "programName": "Bank B", "available": false, "annualRate": "12.00", "loanAmount": "8000000.00",
             "reasons": [{"code": "down_payment_too_low", "message": "down payment must be at least 30% of the price (3000000.00)"}]},
            {"programId": "bank-c", "programName": "Bank C", "available": true, "annualRate": "14.00", "loanAmount": "8000000.00", "reasons": [],
             "payment": {"monthly": "99481.66", "total": "23875598.40", "overpayment": "15875598.40"}}
        ]})
    );
}

#[rstest]
// Stage 1: structure, checked against the request shape before binding.
#[case::term_below_minimum(json!({"termYears": 4}), &["body.termYears"])]
#[case::term_above_maximum(json!({"termYears": 31}), &["body.termYears"])]
#[case::unknown_property_type(json!({"propertyType": "villa"}), &["body.propertyType"])]
#[case::amount_as_json_number(json!({"price": 10_000_000}), &["body.price"])]
#[case::number_as_json_string(json!({"termYears": "20"}), &["body.termYears"])]
#[case::negative_amount(json!({"downPayment": "-1"}), &["body.downPayment"])]
#[case::three_fractional_digits(json!({"price": "100.001"}), &["body.price"])]
#[case::non_ascii_digits(json!({"price": "١٠٠"}), &["body.price"])]
#[case::missing_field(json!({"familyProgram": null}), &["body.familyProgram"])]
#[case::unknown_field(json!({"income": "1"}), &["body.income"])]
#[case::several_structural_errors(json!({"termYears": 3, "propertyType": "villa"}), &["body.propertyType", "body.termYears"])]
#[case::every_structural_error_at_once(json!({"price": 1, "termYears": "x", "income": "1"}), &["body.income", "body.price", "body.termYears"])]
// Business rules run only on structurally valid input.
#[case::structure_is_checked_first(json!({"termYears": 3, "downPayment": "20000000"}), &["body.termYears"])]
// Stage 2: business rules, checked by the domain code.
#[case::zero_price(json!({"price": "0", "downPayment": "0"}), &["body.downPayment", "body.price"])]
#[case::down_payment_equal_to_price(json!({"downPayment": "10000000"}), &["body.downPayment"])]
#[tokio::test]
async fn rejects_invalid_calculations(#[case] changes: Value, #[case] expected: &[&str]) {
    let answer = send(&app(), "POST", "/api/calculate", Some(&with(&changes))).await;
    assert_eq!(error_locations(&answer), expected);
}

#[tokio::test]
async fn reports_business_errors_in_the_problem_format() {
    let answer = send(
        &app(),
        "POST",
        "/api/calculate",
        Some(&with(&json!({"downPayment": "10000000"}))),
    )
    .await;
    assert_eq!(answer.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        answer.body,
        json!({"status": 422, "title": "Unprocessable Entity", "detail": "validation failed",
               "errors": [{"location": "body.downPayment", "message": "must be less than the property price", "value": "10000000"}]})
    );
}

#[tokio::test]
async fn updates_terms_used_by_the_next_calculation() {
    let app = app();
    let answer = send(
        &app,
        "PATCH",
        "/api/programs/bank-b",
        Some(r#"{"annualRate":"5.5","minDownPaymentPercent":"20"}"#),
    )
    .await;
    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(
        answer.body,
        json!({"id": "bank-b", "name": "Bank B", "annualRate": "5.50", "minDownPaymentPercent": "20.00", "propertyTypes": [], "familyProgramOnly": false})
    );
    let offers = send(&app, "POST", "/api/calculate", Some(VALID)).await.body;
    assert_eq!(offers["offers"][1]["available"], true);
    assert_eq!(offers["offers"][1]["annualRate"], "5.50");
}

#[tokio::test]
async fn returns_404_for_an_unknown_program() {
    let answer = send(
        &app(),
        "PATCH",
        "/api/programs/missing",
        Some(r#"{"annualRate":"5"}"#),
    )
    .await;
    assert_eq!(answer.status, StatusCode::NOT_FOUND);
    assert_eq!(
        answer.body,
        json!({"status": 404, "title": "Not Found", "detail": "program not found"})
    );
}

#[rstest]
#[case::empty_patch("{}", "body")]
#[case::rate_out_of_pattern_range(r#"{"annualRate":"100"}"#, "body.annualRate")]
#[case::rate_as_json_number(r#"{"annualRate":5}"#, "body.annualRate")]
#[case::rate_as_null(r#"{"annualRate":null}"#, "body.annualRate")]
#[case::zero_rate_business_rule(r#"{"annualRate":"0"}"#, "body.annualRate")]
#[tokio::test]
async fn rejects_invalid_updates(#[case] body: &str, #[case] expected: &str) {
    assert_eq!(
        error_locations(&send(&app(), "PATCH", "/api/programs/bank-a", Some(body)).await),
        [expected]
    );
}

#[tokio::test]
async fn rejects_a_too_long_program_id() {
    let path = format!("/api/programs/{}", "x".repeat(65));
    assert_eq!(
        error_locations(&send(&app(), "PATCH", &path, Some(r#"{"annualRate":"5"}"#)).await),
        ["path.id"]
    );
}

#[tokio::test]
async fn rejects_malformed_json() {
    let answer = send(&app(), "POST", "/api/calculate", Some("{bad")).await;
    assert_eq!(answer.status, StatusCode::BAD_REQUEST);
    assert_eq!(answer.content_type, "application/problem+json");
}

#[rstest]
#[case::scalar("/docs", "text/html")]
#[case::openapi_json("/openapi.json", "application/json")]
#[case::openapi_yaml("/openapi.yaml", "application/yaml")]
#[tokio::test]
async fn serves_the_docs(#[case] path: &str, #[case] content_type: &str) {
    let answer = send(&app(), "GET", path, None).await;
    assert_eq!(answer.status, StatusCode::OK);
    assert!(
        answer.content_type.starts_with(content_type),
        "{}",
        answer.content_type
    );
}

// The committed contract must match the code; regenerate it with `make rust-openapi`.
#[test]
fn openapi_file_is_up_to_date() {
    let committed: Value = serde_json::from_str(
        &std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/openapi.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(
        committed,
        api::openapi(),
        "openapi.json is out of date: run `make rust-openapi`"
    );
}
