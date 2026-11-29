//! The Mortgage Lab API server.
//!
//!   cargo run                 start the server on ADDR (default 127.0.0.1:8084; docs at /docs)
//!   cargo run -- openapi      print the `OpenAPI` document as JSON and exit
use std::sync::Arc;

use mortgage_lab::api;
use mortgage_lab::store::ProgramStore;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("openapi") {
        println!("{}", api::openapi_json());
        return Ok(());
    }
    let addr = std::env::var("ADDR").unwrap_or_else(|_| "127.0.0.1:8084".to_owned());
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    eprintln!("API docs: http://{addr}/docs");
    axum::serve(listener, api::router(Arc::new(ProgramStore::default())))
        .with_graceful_shutdown(shutdown())
        .await
}

/// Ctrl+C or SIGTERM (docker stop).
async fn shutdown() {
    let interrupt = async {
        tokio::signal::ctrl_c()
            .await
            .expect("a Ctrl+C handler can be installed");
    };
    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("a SIGTERM handler can be installed")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { () = interrupt => {}, () = terminate => {} }
}
