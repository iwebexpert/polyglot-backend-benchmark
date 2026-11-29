//! HTTP: routes, `OpenAPI` document and the Scalar page.
pub mod contract;
pub mod problem;
pub mod validation;

use std::sync::Arc;

use axum::Json;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::header;
use axum::response::{Html, IntoResponse};
use axum::routing::{get, patch, post};
use serde::de::DeserializeOwned;
use utoipa::OpenApi;

use self::contract::{
    CalculateRequest, CalculateResponse, OfferDto, ProgramDto, ProgramList, UpdateProgramRequest,
};
use self::problem::{ErrorDetail, ErrorModel, Problem};
use self::validation::{CALCULATE_REQUEST, Shape, UPDATE_PROGRAM_REQUEST};
use crate::domain::calculate;
use crate::store::{ProgramStore, UpdateResult};

const PROGRAM_ID_MAX_LENGTH: usize = 64;

pub fn router(store: Arc<ProgramStore>) -> Router {
    Router::new()
        .route("/api/programs", get(list_programs))
        .route("/api/calculate", post(calculate_offers))
        .route("/api/programs/{id}", patch(update_program))
        .route("/docs", get(|| async { Html(DOCS_PAGE) }))
        .route(
            "/openapi.json",
            get(|| async { ([(header::CONTENT_TYPE, "application/json")], openapi_json()) }),
        )
        .route(
            "/openapi.yaml",
            get(|| async { ([(header::CONTENT_TYPE, "application/yaml")], openapi_yaml()) }),
        )
        .fallback(|| async { Problem::not_found("no such endpoint").into_response() })
        .with_state(store)
}

#[utoipa::path(
    get,
    path = "/api/programs",
    operation_id = "list-programs",
    tag = "Programs",
    summary = "List bank programs",
    description = "Returns all bank programs with their current terms and eligibility conditions.",
    responses((status = 200, description = "OK", body = ProgramList)),
)]
async fn list_programs(State(store): State<Arc<ProgramStore>>) -> Json<ProgramList> {
    Json(ProgramList {
        programs: store.list().iter().map(ProgramDto::from).collect(),
    })
}

#[utoipa::path(
    post,
    path = "/api/calculate",
    operation_id = "calculate-offers",
    tag = "Calculator",
    summary = "Calculate mortgage offers",
    description = "Calculates an offer for every program.\n\nInvalid input is rejected with **422** in one error format, in two stages:\n1. **Structure** (the Rust request type): required fields, JSON types, string patterns, `termYears` range, `propertyType` values, unknown fields.\n2. **Business rules** (domain code): `price > 0`, `downPayment < price`.\n\nAn unavailable program is **not** an error: its offer has `available: false`, no `payment` and a list of `reasons`.",
    request_body = CalculateRequest,
    responses(
        (status = 200, description = "OK", body = CalculateResponse),
        (status = 422, description = "Invalid input", body = ErrorModel, content_type = "application/problem+json"),
    ),
)]
async fn calculate_offers(
    State(store): State<Arc<ProgramStore>>,
    body: Bytes,
) -> Result<Json<CalculateResponse>, Problem> {
    let request: CalculateRequest = bind(&body, &CALCULATE_REQUEST)?;
    let programs = store.list();
    let offers = calculate(&request.to_domain(), &programs)
        .map_err(|errors| Problem::from_domain(&errors))?;
    Ok(Json(CalculateResponse {
        offers: offers.iter().map(OfferDto::from).collect(),
    }))
}

#[utoipa::path(
    patch,
    path = "/api/programs/{id}",
    operation_id = "update-program",
    tag = "Programs",
    summary = "Update program terms",
    description = "Changes the interest rate and/or the minimum down payment. Fields that are not sent stay unchanged. New terms apply to subsequent calculations.",
    params(("id" = String, Path, description = "Program ID.", max_length = 64, example = "bank-a")),
    request_body = UpdateProgramRequest,
    responses(
        (status = 200, description = "OK", body = ProgramDto),
        (status = 404, description = "Program not found", body = ErrorModel, content_type = "application/problem+json"),
        (status = 422, description = "Invalid input", body = ErrorModel, content_type = "application/problem+json"),
    ),
)]
async fn update_program(
    State(store): State<Arc<ProgramStore>>,
    Path(id): Path<String>,
    body: Bytes,
) -> Result<Json<ProgramDto>, Problem> {
    if id.chars().count() > PROGRAM_ID_MAX_LENGTH {
        let message = format!("expected length <= {PROGRAM_ID_MAX_LENGTH}");
        return Err(Problem::validation(vec![ErrorDetail::new(
            "path.id",
            message,
            Some(id.into()),
        )]));
    }
    let request: UpdateProgramRequest = bind(&body, &UPDATE_PROGRAM_REQUEST)?;
    match store.update_terms(&id, &request.to_domain()) {
        UpdateResult::Updated(program) => Ok(Json(ProgramDto::from(&program))),
        UpdateResult::Invalid(errors) => Err(Problem::from_domain(&errors)),
        UpdateResult::NotFound => Err(Problem::not_found("program not found")),
    }
}

/// Parses the body, checks its structure (every error at once), then binds it.
fn bind<T: DeserializeOwned>(body: &[u8], shape: &Shape) -> Result<T, Problem> {
    let value: serde_json::Value = serde_json::from_slice(body).map_err(|e| {
        Problem::bad_request(
            "malformed JSON",
            vec![ErrorDetail::new("body", e.to_string(), None)],
        )
    })?;
    let errors = validation::check(&value, shape);
    if !errors.is_empty() {
        return Err(Problem::validation(errors));
    }
    // The shape check guarantees that binding succeeds.
    Ok(serde_json::from_value(value).expect("a body that passed the shape check binds"))
}

#[derive(OpenApi)]
#[openapi(
    info(title = "Mortgage Lab API (Rust)", version = "0.1.0", description = "Experimental mortgage calculator. All bank programs are fictional."),
    paths(list_programs, calculate_offers, update_program),
    tags((name = "Calculator"), (name = "Programs")),
)]
pub struct ApiDoc;

/// Examples of properties that reference a component. utoipa keeps only `description`
/// next to a `$ref`, so they are added to the document here; without them the API
/// reference would fill in the components' own examples (a down payment equal to the price).
const REF_EXAMPLES: &[(&str, &str, &str)] = &[
    ("CalculateRequest", "price", "500000"),
    ("CalculateRequest", "downPayment", "100000"),
    ("CalculateRequest", "propertyType", "new_building"),
    ("UpdateProgramRequest", "annualRate", "5.50"),
    ("UpdateProgramRequest", "minDownPaymentPercent", "15.00"),
    ("Program", "minDownPaymentPercent", "20.00"),
    ("Offer", "loanAmount", "400000.00"),
    ("Payment", "total", "863352.00"),
    ("Payment", "overpayment", "463352.00"),
    ("Reason", "code", "down_payment_too_low"),
];

/// The `OpenAPI` 3.1 document generated from the code.
pub fn openapi() -> serde_json::Value {
    let mut document =
        serde_json::to_value(ApiDoc::openapi()).expect("the OpenAPI document serializes");
    for (schema, property, example) in REF_EXAMPLES {
        document["components"]["schemas"][schema]["properties"][property]["examples"] =
            serde_json::json!([example]);
    }
    document
}

pub fn openapi_json() -> String {
    serde_json::to_string_pretty(&openapi()).expect("the OpenAPI document serializes")
}

pub fn openapi_yaml() -> String {
    yaml_serde::to_string(&openapi()).expect("the OpenAPI document serializes")
}

/// Scalar, pinned, without the AI agent, telemetry or the hosted-service toolbar,
/// exactly as in the other backends.
const DOCS_PAGE: &str = r"<!doctype html>
<html>
  <head>
    <title>Mortgage Lab API (Rust)</title>
    <meta charset='utf-8' />
    <meta name='viewport' content='width=device-width, initial-scale=1' />
  </head>
  <body>
    <div id='app'></div>
    <script src='https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.85.0'></script>
    <script>
      Scalar.createApiReference('#app', {
        url: '/openapi.json',
        agent: { disabled: true },
        telemetry: false,
        showDeveloperTools: 'never',
      })
    </script>
  </body>
</html>
";
