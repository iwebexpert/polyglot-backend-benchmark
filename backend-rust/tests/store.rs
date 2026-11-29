use mortgage_lab::domain::TermsUpdate;
use mortgage_lab::store::{ProgramStore, UpdateResult};
use rust_decimal::Decimal;

fn rate(value: i64) -> TermsUpdate {
    TermsUpdate {
        annual_rate: Some(Decimal::new(value, 0)),
        ..TermsUpdate::default()
    }
}

#[test]
fn updates_terms() {
    let store = ProgramStore::default();
    assert!(matches!(
        store.update_terms(
            "bank-b",
            &TermsUpdate {
                annual_rate: Some("7.25".parse().unwrap()),
                ..TermsUpdate::default()
            }
        ),
        UpdateResult::Updated(_)
    ));
    assert_eq!(store.list()[1].annual_rate.to_string(), "7.25");
    assert_eq!(
        store.update_terms("missing", &rate(5)),
        UpdateResult::NotFound
    );
    assert!(matches!(
        store.update_terms("bank-b", &rate(0)),
        UpdateResult::Invalid(_)
    ));
    assert_eq!(
        store.list()[1].annual_rate.to_string(),
        "7.25",
        "a rejected update changes nothing"
    );
}

#[test]
fn handles_concurrent_reads_and_updates() {
    let store = ProgramStore::default();
    std::thread::scope(|scope| {
        for i in 0..1000 {
            let store = &store;
            scope.spawn(move || {
                store.update_terms("bank-c", &rate(i % 20 + 1));
                store.list();
            });
        }
    });
    assert!((Decimal::ONE..=Decimal::new(20, 0)).contains(&store.list()[2].annual_rate));
}
