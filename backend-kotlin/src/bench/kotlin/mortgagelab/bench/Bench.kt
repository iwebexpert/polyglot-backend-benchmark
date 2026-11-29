// In-process benchmark of the domain calculations, without HTTP or Spring.
//
// Reads a workload from stdin and prints one JSON document to stdout. The same
// protocol is implemented for all eight backends; see benchmarks/README.md.
//
//   config <warmupSeconds> <samples> <minSampleMs> <threads>
//   annuity <principal> <annualRatePercent> <months>
//   application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
package mortgagelab.bench

import mortgagelab.domain.Application
import mortgagelab.domain.BankProgram
import mortgagelab.domain.DEFAULT_PROGRAMS
import mortgagelab.domain.MONEY_SCALE
import mortgagelab.domain.Offer
import mortgagelab.domain.PropertyType
import mortgagelab.domain.Validated
import mortgagelab.domain.annuityPayment
import mortgagelab.domain.calculate
import java.lang.management.ManagementFactory
import java.math.BigDecimal
import kotlin.system.exitProcess

data class Config(val warmupSeconds: Double, val samples: Int, val minSampleMs: Double, val threads: Int)

data class AnnuityInput(val principal: BigDecimal, val rate: BigDecimal, val months: Int)

data class Result(
    val name: String,
    val threads: Int,
    val opsPerRep: Int,
    val reps: Int,
    val nsPerOp: List<Double>,
    val allocBytesPerOp: Double?,
    val checksum: String = "",
)

@Volatile
private var sink: Any? = null // keeps results observable, so the JIT cannot drop the work

private val threadBean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean

fun main() {
    val (config, annuities, apps) = parse(generateSequence(::readlnOrNull))
    val programs = DEFAULT_PROGRAMS
    val single = annuities.take(1)

    fun annuityRep(inputs: List<AnnuityInput>): Any {
        var last: Any = BigDecimal.ZERO
        for (i in inputs) last = annuityPayment(i.principal, i.rate, i.months).monthly
        return last
    }

    fun offersRep(): Any {
        var last: Any = BigDecimal.ZERO
        for (app in apps) last = offers(app, programs).last().loanAmount
        return last
    }

    val results = mutableListOf(
        measure(config, "annuity_single", 1) { annuityRep(single) }.copy(checksum = annuityChecksum(single)),
        measure(config, "annuity_batch", annuities.size) { annuityRep(annuities) }.copy(checksum = annuityChecksum(annuities)),
        measure(config, "offers_batch", apps.size, ::offersRep).copy(checksum = offersChecksum(apps, programs)),
    )
    results += measureParallel(config, "offers_parallel", apps.size, ::offersRep).copy(checksum = results[2].checksum)

    val runtime = "${System.getProperty("java.vm.name")} ${System.getProperty("java.runtime.version")} " +
        "(Kotlin ${KotlinVersion.CURRENT}) ${System.getProperty("os.name")}/${System.getProperty("os.arch")}"
    val gc = ManagementFactory.getGarbageCollectorMXBeans().joinToString { it.name }
    println(
        """{"runtime":${json(runtime)},"library":"java.math.BigDecimal (arbitrary precision, JDK)",""" +
            """"cpus":${Runtime.getRuntime().availableProcessors()},"gc":${json(gc)},""" +
            """"workloads":[${results.joinToString(",", transform = ::toJson)}],"sink":${json(sink.toString())}}""",
    )
}

private fun offers(app: Application, programs: List<BankProgram>): List<Offer> =
    when (val result = calculate(app, programs)) {
        is Validated.Valid -> result.value
        is Validated.Invalid -> fail("invalid application $app: ${result.errors}")
    }

/** Warms up, calibrates the repetitions per sample and records ns/op per sample. */
fun measure(cfg: Config, name: String, opsPerRep: Int, rep: () -> Any): Result {
    val warmupEnd = System.nanoTime() + (cfg.warmupSeconds * 1e9).toLong()
    while (System.nanoTime() < warmupEnd) sink = rep()
    fun time(n: Int): Double {
        val start = System.nanoTime()
        repeat(n) { sink = rep() }
        return (System.nanoTime() - start) / 1e6
    }
    val reps = calibrate(cfg, ::time)
    var allocated = 0L
    val nsPerOp = List(cfg.samples) {
        val before = threadBean.currentThreadAllocatedBytes
        val ms = time(reps)
        allocated += threadBean.currentThreadAllocatedBytes - before
        ms * 1e6 / (reps.toDouble() * opsPerRep)
    }
    return Result(name, 1, opsPerRep, reps, nsPerOp, allocated / (reps.toDouble() * opsPerRep * cfg.samples))
}

/** Every thread runs the same repetitions at once; ns/op is wall-clock time over the operations of all threads. */
fun measureParallel(cfg: Config, name: String, opsPerRep: Int, rep: () -> Any): Result {
    fun run(n: Int): Double {
        val last = arrayOfNulls<Any>(cfg.threads) // one slot per thread: no shared writes
        val threads = List(cfg.threads) { t -> Thread { repeat(n) { last[t] = rep() } } }
        val start = System.nanoTime()
        threads.forEach(Thread::start)
        threads.forEach(Thread::join)
        val elapsed = (System.nanoTime() - start) / 1e6
        sink = last[0]
        return elapsed
    }
    val warmupEnd = System.nanoTime() + (cfg.warmupSeconds * 1e9).toLong()
    while (System.nanoTime() < warmupEnd) run(1)
    val reps = calibrate(cfg, ::run)
    val nsPerOp = List(cfg.samples) { run(reps) * 1e6 / (reps.toDouble() * opsPerRep * cfg.threads) }
    return Result(name, cfg.threads, opsPerRep, reps, nsPerOp, null)
}

private fun calibrate(cfg: Config, time: (Int) -> Double): Int {
    var reps = 1
    while (time(reps) < cfg.minSampleMs) reps *= 2
    return reps
}

private fun annuityChecksum(inputs: List<AnnuityInput>): String {
    var monthly = BigDecimal.ZERO
    var over = BigDecimal.ZERO
    for (i in inputs) {
        val p = annuityPayment(i.principal, i.rate, i.months)
        monthly += p.monthly
        over += p.overpayment
    }
    return "${monthly.money()}|${over.money()}"
}

private fun offersChecksum(apps: List<Application>, programs: List<BankProgram>): String {
    var monthly = BigDecimal.ZERO
    var available = 0
    var reasons = 0
    for (app in apps) {
        for (offer in offers(app, programs)) {
            when (offer) {
                is Offer.Available -> {
                    monthly += offer.payment.monthly
                    available++
                }
                is Offer.Unavailable -> reasons += offer.reasons.size
            }
        }
    }
    return "${monthly.money()}|$available|$reasons"
}

private fun BigDecimal.money() = setScale(MONEY_SCALE).toPlainString()

private fun parse(lines: Sequence<String>): Triple<Config, List<AnnuityInput>, List<Application>> {
    var config: Config? = null
    val annuities = mutableListOf<AnnuityInput>()
    val apps = mutableListOf<Application>()
    for (line in lines) {
        val f = line.trim().split(Regex("\\s+"))
        when (f[0]) {
            "config" -> config = Config(f[1].toDouble(), f[2].toInt(), f[3].toDouble(), f[4].toInt())
            "annuity" -> annuities += AnnuityInput(BigDecimal(f[1]), BigDecimal(f[2]), f[3].toInt())
            "application" -> apps += Application(
                price = BigDecimal(f[1]),
                downPayment = BigDecimal(f[2]),
                termYears = f[3].toInt(),
                propertyType = PropertyType.entries.first { it.code == f[4] },
                familyProgram = f[5] == "1",
            )
        }
    }
    if (config == null || annuities.isEmpty() || apps.isEmpty()) fail("incomplete input: need config, annuity and application lines")
    return Triple(config, annuities, apps)
}

private fun toJson(r: Result) =
    """{"name":${json(r.name)},"threads":${r.threads},"opsPerRep":${r.opsPerRep},"reps":${r.reps},""" +
        """"nsPerOp":[${r.nsPerOp.joinToString(",")}],"allocBytesPerOp":${r.allocBytesPerOp},"checksum":${json(r.checksum)}}"""

private fun json(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

private fun fail(message: String): Nothing {
    System.err.println("bench: $message")
    exitProcess(1)
}
