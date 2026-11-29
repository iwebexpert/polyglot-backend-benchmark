//! In-memory program store. Readers get an `Arc` snapshot and never hold the lock while
//! calculating; an update replaces the whole list (copy on write).
use std::sync::{Arc, RwLock};

use crate::domain::{FieldError, Program, TermsUpdate, default_programs};

pub struct ProgramStore {
    programs: RwLock<Arc<Vec<Program>>>,
}

#[derive(Debug, PartialEq)]
pub enum UpdateResult {
    Updated(Program),
    Invalid(Vec<FieldError>),
    NotFound,
}

impl Default for ProgramStore {
    fn default() -> Self {
        Self {
            programs: RwLock::new(Arc::new(default_programs())),
        }
    }
}

impl ProgramStore {
    pub fn list(&self) -> Arc<Vec<Program>> {
        Arc::clone(
            &self
                .programs
                .read()
                .expect("the lock is never poisoned: no code panics while holding it"),
        )
    }

    pub fn update_terms(&self, id: &str, update: &TermsUpdate) -> UpdateResult {
        let mut guard = self
            .programs
            .write()
            .expect("the lock is never poisoned: no code panics while holding it");
        let Some(index) = guard.iter().position(|p| p.id == id) else {
            return UpdateResult::NotFound;
        };
        match guard[index].with_terms(update) {
            Ok(program) => {
                let mut next = guard.as_ref().clone();
                next[index] = program.clone();
                *guard = Arc::new(next);
                UpdateResult::Updated(program)
            }
            Err(errors) => UpdateResult::Invalid(errors),
        }
    }
}
