//! The mortgage domain: plain Rust types and functions. The only dependency is
//! `rust_decimal`, the money type; nothing here knows about HTTP or JSON.
mod annuity;
mod model;
mod mortgage;
mod rules;

pub use annuity::{MONEY_SCALE, MonthsOutOfRange, annuity_payment};
pub use model::*;
pub use mortgage::{calculate, default_programs};
pub use rules::*;
