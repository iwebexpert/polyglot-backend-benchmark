"""In-process benchmark of the domain calculations, without HTTP or FastAPI.

Reads a workload from stdin and prints one JSON document to stdout. The same protocol is implemented for
every backend; see benchmarks/README.md.

    config <warmupSeconds> <samples> <minSampleMs> <threads>
    annuity <principal> <annualRatePercent> <months>
    application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>

The parallel workload runs in worker processes (concurrent.futures.ProcessPoolExecutor): CPython's standard
way to use several cores for CPU-bound Python code, since the global interpreter lock lets one thread at a
time run Python bytecode. Each worker parses the input once; all of them are started before any timing.
"""

import json
import os
import platform
import sys
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ProcessPoolExecutor, wait
from dataclasses import dataclass
from decimal import Decimal
from multiprocessing import Barrier
from multiprocessing.synchronize import Barrier as BarrierType
from typing import Any

from mortgage_lab.domain import (
    DECIMAL,
    Application,
    Payment,
    Program,
    PropertyType,
    Unavailable,
    annuity_payment,
    calculate,
    default_programs,
    fixed,
)


@dataclass(frozen=True)
class Config:
    warmup_ns: int
    samples: int
    min_sample_ns: int
    threads: int


@dataclass(frozen=True)
class AnnuityInput:
    principal: Decimal
    rate: Decimal
    months: int


@dataclass(frozen=True)
class Workload:
    config: Config
    annuities: list[AnnuityInput]
    applications: list[Application]


PROGRAMS = default_programs()
sink: object = None  # keeps the last result observable


def annuity_rep(inputs: Sequence[AnnuityInput]) -> Callable[[], object]:
    def rep() -> object:
        last: object = None
        for i in inputs:
            last = annuity_payment(i.principal, i.rate, i.months).monthly
        return last

    return rep


def offers_rep(applications: Sequence[Application], programs: Sequence[Program]) -> Callable[[], object]:
    def rep() -> object:
        last: object = None
        for application in applications:
            last = calculate(application, programs)[-1].loan_amount
        return last

    return rep


def run(rep: Callable[[], object], reps: int) -> int:
    """Runs `reps` repetitions and returns the elapsed nanoseconds."""
    global sink  # noqa: PLW0603 (the sink is the point)
    start = time.perf_counter_ns()
    for _ in range(reps):
        sink = rep()
    return time.perf_counter_ns() - start


def calibrate(config: Config, timed: Callable[[int], int]) -> int:
    reps = 1
    while timed(reps) < config.min_sample_ns:
        reps *= 2
    return reps


def measure(config: Config, name: str, ops_per_rep: int, rep: Callable[[], object]) -> dict[str, Any]:
    """Warms up, calibrates the repetitions per sample and records ns/op per sample."""
    deadline = time.perf_counter_ns() + config.warmup_ns
    while time.perf_counter_ns() < deadline:
        run(rep, 1)
    reps = calibrate(config, lambda n: run(rep, n))
    ns_per_op = [run(rep, reps) / (reps * ops_per_rep) for _ in range(config.samples)]
    return result(name, 1, ops_per_rep, reps, ns_per_op)


# --- Parallel workload: the same repetitions in every worker process at once ---------------------------

_worker_rep: Callable[[], object] | None = None
_worker_barrier: BarrierType | None = None


def _start_worker(text: str, barrier: BarrierType) -> None:
    global _worker_rep, _worker_barrier  # noqa: PLW0603 (per-process state of the pool's workers)
    _worker_rep = offers_rep(parse(text).applications, PROGRAMS)
    _worker_barrier = barrier


def _wait_for_all_workers() -> int:
    assert _worker_barrier is not None
    _worker_barrier.wait()
    return os.getpid()


def _run_in_worker(reps: int) -> int:
    assert _worker_rep is not None
    return run(_worker_rep, reps)


def measure_parallel(config: Config, name: str, ops_per_rep: int, text: str) -> dict[str, Any]:
    """ns/op is wall-clock time over the operations of all workers (inverse throughput)."""
    workers = config.threads
    barrier = Barrier(workers)
    with ProcessPoolExecutor(max_workers=workers, initializer=_start_worker, initargs=(text, barrier)) as pool:
        # Each task waits until every worker holds one: all processes exist before anything is timed.
        pids = {f.result() for f in [pool.submit(_wait_for_all_workers) for _ in range(workers)]}
        assert len(pids) == workers, "every worker process is running"

        def timed(reps: int) -> int:
            start = time.perf_counter_ns()
            wait([pool.submit(_run_in_worker, reps) for _ in range(workers)])
            return time.perf_counter_ns() - start

        deadline = time.perf_counter_ns() + config.warmup_ns
        while time.perf_counter_ns() < deadline:
            timed(1)
        reps = calibrate(config, timed)
        ns_per_op = [timed(reps) / (reps * ops_per_rep * workers) for _ in range(config.samples)]
    return result(name, workers, ops_per_rep, reps, ns_per_op)


def result(name: str, threads: int, ops_per_rep: int, reps: int, ns_per_op: list[float]) -> dict[str, Any]:
    # CPython has no counter of the bytes a thread allocates (tracemalloc reports live and peak memory only).
    return {
        "name": name,
        "threads": threads,
        "opsPerRep": ops_per_rep,
        "reps": reps,
        "nsPerOp": ns_per_op,
        "allocBytesPerOp": None,
    }


# --- Checksums and input ---------------------------------------------------------------------------------


def annuity_checksum(inputs: Sequence[AnnuityInput]) -> str:
    monthly = over = Decimal(0)
    for i in inputs:
        p = annuity_payment(i.principal, i.rate, i.months)
        monthly = DECIMAL.add(monthly, p.monthly)
        over = DECIMAL.add(over, p.overpayment)
    return f"{fixed(monthly)}|{fixed(over)}"


def offers_checksum(applications: Sequence[Application], programs: Sequence[Program]) -> str:
    monthly, available, reasons = Decimal(0), 0, 0
    for application in applications:
        for offer in calculate(application, programs):
            match offer.outcome:
                case Payment() as payment:
                    monthly = DECIMAL.add(monthly, payment.monthly)
                    available += 1
                case Unavailable(unavailable):
                    reasons += len(unavailable)
    return f"{fixed(monthly)}|{available}|{reasons}"


def parse(text: str) -> Workload:
    config: Config | None = None
    annuities: list[AnnuityInput] = []
    applications: list[Application] = []
    for line in text.splitlines():
        match line.split():
            case ["config", warmup, samples, min_sample, threads]:
                config = Config(
                    warmup_ns=int(float(warmup) * 1e9),
                    samples=int(samples),
                    min_sample_ns=int(float(min_sample) * 1e6),
                    threads=int(threads),
                )
            case ["annuity", principal, rate, months]:
                annuities.append(AnnuityInput(Decimal(principal), Decimal(rate), int(months)))
            case ["application", price, down, term, property_type, family]:
                applications.append(
                    Application(Decimal(price), Decimal(down), int(term), PropertyType(property_type), family == "1")
                )
            case _:
                pass
    if config is None or not annuities or not applications:
        sys.exit("bench: incomplete input: need config, annuity and application lines")
    return Workload(config, annuities, applications)


def main() -> None:
    text = sys.stdin.read()
    workload = parse(text)
    config, annuities, applications = workload.config, workload.annuities, workload.applications
    single = annuities[:1]
    offers = offers_checksum(applications, PROGRAMS)
    workloads = [
        measure(config, "annuity_single", 1, annuity_rep(single)) | {"checksum": annuity_checksum(single)},
        measure(config, "annuity_batch", len(annuities), annuity_rep(annuities))
        | {"checksum": annuity_checksum(annuities)},
        measure(config, "offers_batch", len(applications), offers_rep(applications, PROGRAMS)) | {"checksum": offers},
        measure_parallel(config, "offers_parallel", len(applications), text) | {"checksum": offers},
    ]
    output = {
        "runtime": f"CPython {platform.python_version()} {sys.platform}/{platform.machine()}",
        "library": "decimal (standard library, libmpdec; context of 60 significant digits)",
        "cpus": os.process_cpu_count(),
        "gc": "reference counting + cyclic garbage collector (CPython defaults)",
        "workloads": workloads,
        "sink": str(sink),
    }
    print(json.dumps(output))


if __name__ == "__main__":
    main()
