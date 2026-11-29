//! The Mortgage Lab API in Rust: Axum for HTTP, utoipa for `OpenAPI`, `rust_decimal` for money.
//!
//! - [`domain`]: the mortgage calculation and its rules, independent of any web framework;
//! - [`store`]: the in-memory program store;
//! - [`api`]: the HTTP contract, validation, errors, `OpenAPI` document and routes.
pub mod api;
pub mod domain;
pub mod store;
