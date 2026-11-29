//! In-process benchmark of the domain calculations, without HTTP.
//!
//! Reads a workload from stdin and prints one JSON document to stdout. The same
//! protocol is implemented for all eight backends; see benchmarks/README.md.
//!
//!   config <warmupSeconds> <samples> <minSampleMs> <threads>
//!   annuity <principal> <annualRatePercent> <months>
//!   application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
#![allow(unsafe_code, reason = "the counting allocator below")]
#![allow(
    clippy::cast_precision_loss,
    reason = "timings and counts are reported as f64"
)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::hint::black_box;
use std::io::Read;
use std::time::{Duration, Instant};

use mortgage_lab::domain::{
    Application, Outcome, Program, PropertyType, annuity_payment, calculate, default_programs,
    fixed,
};
use rust_decimal::Decimal;
use serde_json::json;

/// Counts the bytes allocated by the current thread (Rust has no built-in counter).
/// Thread-local, so threads of the parallel workload do not contend on it.
struct CountingAllocator;

thread_local! {
    static ALLOCATED: Cell<u64> = const { Cell::new(0) };
}

// SAFETY: every call is forwarded unchanged to the system allocator; the counter is a
// plain thread-local integer that never allocates.
unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let _ = ALLOCATED.try_with(|c| c.set(c.get() + layout.size() as u64));
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let _ = ALLOCATED.try_with(|c| c.set(c.get() + new_size as u64));
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static GLOBAL: CountingAllocator = CountingAllocator;

struct Config {
    warmup: Duration,
    samples: usize,
    min_sample: Duration,
    threads: usize,
}

struct AnnuityInput {
    principal: Decimal,
    rate: Decimal,
    months: i32,
}

fn main() {
    let (config, annuities, apps) = parse();
    let programs = default_programs();
    let single = &annuities[..1];

    let annuity_rep = |inputs: &[AnnuityInput]| {
        let mut last = Decimal::ZERO;
        for i in inputs {
            last = annuity_payment(i.principal, i.rate, i.months)
                .expect("valid months")
                .monthly;
        }
        last
    };
    let offers_rep = || {
        let mut last = Decimal::ZERO;
        for app in &apps {
            last = calculate(app, &programs)
                .expect("valid application")
                .last()
                .expect("three offers")
                .loan_amount;
        }
        last
    };

    let mut workloads = vec![
        measure(
            &config,
            "annuity_single",
            1,
            || annuity_rep(single),
            &annuity_checksum(single),
        ),
        measure(
            &config,
            "annuity_batch",
            annuities.len(),
            || annuity_rep(&annuities),
            &annuity_checksum(&annuities),
        ),
        measure(
            &config,
            "offers_batch",
            apps.len(),
            offers_rep,
            &offers_checksum(&apps, &programs),
        ),
    ];
    workloads.push(measure_parallel(
        &config,
        "offers_parallel",
        apps.len(),
        offers_rep,
        &offers_checksum(&apps, &programs),
    ));

    let output = json!({
        "runtime": format!("Rust {} {}/{}", env!("CARGO_PKG_RUST_VERSION"), std::env::consts::OS, std::env::consts::ARCH),
        "library": "rust_decimal 1.43 (96-bit, fixed size)",
        "cpus": std::thread::available_parallelism().map_or(1, std::num::NonZero::get),
        "gc": "none (ownership, no garbage collector)",
        "workloads": workloads,
    });
    println!("{output}");
}

/// Warms up, calibrates the repetitions per sample and records ns/op per sample.
fn measure(
    config: &Config,
    name: &str,
    ops_per_rep: usize,
    rep: impl Fn() -> Decimal,
    checksum: &str,
) -> serde_json::Value {
    let start = Instant::now();
    while start.elapsed() < config.warmup {
        black_box(rep());
    }
    let time = |n: usize| {
        let start = Instant::now();
        for _ in 0..n {
            black_box(rep());
        }
        start.elapsed()
    };
    let reps = calibrate(config, time);
    let mut ns_per_op = Vec::new();
    let mut allocated = 0;
    for _ in 0..config.samples {
        let before = ALLOCATED.with(Cell::get);
        let elapsed = time(reps);
        allocated += ALLOCATED.with(Cell::get) - before;
        ns_per_op.push(elapsed.as_nanos() as f64 / (reps * ops_per_rep) as f64);
    }
    let alloc_per_op = allocated as f64 / (reps * ops_per_rep * config.samples) as f64;
    json!({ "name": name, "threads": 1, "opsPerRep": ops_per_rep, "reps": reps, "nsPerOp": ns_per_op, "allocBytesPerOp": alloc_per_op, "checksum": checksum })
}

/// Every thread runs the same repetitions at once; ns/op is wall-clock time over the
/// operations of all threads (inverse throughput).
fn measure_parallel(
    config: &Config,
    name: &str,
    ops_per_rep: usize,
    rep: impl Fn() -> Decimal + Sync,
    checksum: &str,
) -> serde_json::Value {
    let run = |n: usize| {
        let start = Instant::now();
        std::thread::scope(|scope| {
            for _ in 0..config.threads {
                scope.spawn(|| {
                    for _ in 0..n {
                        black_box(rep());
                    }
                });
            }
        });
        start.elapsed()
    };
    let start = Instant::now();
    while start.elapsed() < config.warmup {
        run(1);
    }
    let reps = calibrate(config, run);
    let ns_per_op: Vec<f64> = (0..config.samples)
        .map(|_| run(reps).as_nanos() as f64 / (reps * ops_per_rep * config.threads) as f64)
        .collect();
    json!({ "name": name, "threads": config.threads, "opsPerRep": ops_per_rep, "reps": reps, "nsPerOp": ns_per_op, "allocBytesPerOp": null, "checksum": checksum })
}

fn calibrate(config: &Config, time: impl Fn(usize) -> Duration) -> usize {
    let mut reps = 1;
    while time(reps) < config.min_sample {
        reps *= 2;
    }
    reps
}

fn annuity_checksum(inputs: &[AnnuityInput]) -> String {
    let (mut monthly, mut over) = (Decimal::ZERO, Decimal::ZERO);
    for i in inputs {
        let p = annuity_payment(i.principal, i.rate, i.months).expect("valid months");
        monthly += p.monthly;
        over += p.overpayment;
    }
    format!("{}|{}", fixed(monthly, 2), fixed(over, 2))
}

fn offers_checksum(apps: &[Application], programs: &[Program]) -> String {
    let (mut monthly, mut available, mut reasons) = (Decimal::ZERO, 0, 0);
    for app in apps {
        for offer in calculate(app, programs).expect("valid application") {
            match offer.outcome {
                Outcome::Available(payment) => {
                    monthly += payment.monthly;
                    available += 1;
                }
                Outcome::Unavailable(r) => reasons += r.len(),
            }
        }
    }
    format!("{}|{available}|{reasons}", fixed(monthly, 2))
}

fn parse() -> (Config, Vec<AnnuityInput>, Vec<Application>) {
    let mut text = String::new();
    std::io::stdin()
        .read_to_string(&mut text)
        .expect("stdin is readable");
    let mut config = None;
    let (mut annuities, mut apps) = (Vec::new(), Vec::new());
    let dec = |s: &str| s.parse::<Decimal>().expect("a decimal");
    for line in text.lines() {
        let f: Vec<&str> = line.split_whitespace().collect();
        match f.as_slice() {
            ["config", warmup, samples, min_sample, threads] => {
                config = Some(Config {
                    warmup: Duration::from_secs_f64(warmup.parse().expect("seconds")),
                    samples: samples.parse().expect("a count"),
                    min_sample: Duration::from_secs_f64(
                        min_sample.parse::<f64>().expect("milliseconds") / 1000.0,
                    ),
                    threads: threads.parse().expect("a count"),
                });
            }
            ["annuity", principal, rate, months] => annuities.push(AnnuityInput {
                principal: dec(principal),
                rate: dec(rate),
                months: months.parse().expect("months"),
            }),
            ["application", price, down, term, property_type, family] => apps.push(Application {
                price: dec(price),
                down_payment: dec(down),
                term_years: term.parse().expect("years"),
                property_type: PropertyType::from_code(property_type).expect("a property type"),
                family_program: *family == "1",
            }),
            _ => {}
        }
    }
    let config = config.expect("a config line");
    assert!(
        !annuities.is_empty() && !apps.is_empty(),
        "incomplete input: need annuity and application lines"
    );
    (config, annuities, apps)
}
