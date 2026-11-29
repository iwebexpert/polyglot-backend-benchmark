// In-process benchmark of the domain calculations, without HTTP or Spring.
//
// Reads a workload from stdin and prints one JSON document to stdout. The same
// protocol is implemented for all backends; see benchmarks/README.md.
//
//   config <warmupSeconds> <samples> <minSampleMs> <threads>
//   annuity <principal> <annualRatePercent> <months>
//   application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
package mortgagelab.bench;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.lang.management.ManagementFactory;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.IntToDoubleFunction;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import mortgagelab.domain.Annuity;
import mortgagelab.domain.Application;
import mortgagelab.domain.BankProgram;
import mortgagelab.domain.Mortgage;
import mortgagelab.domain.Offer;
import mortgagelab.domain.PropertyType;
import mortgagelab.domain.Validated;

public final class Bench {
  record Config(double warmupSeconds, int samples, double minSampleMs, int threads) {}

  record AnnuityInput(BigDecimal principal, BigDecimal rate, int months) {}

  record Input(Config config, List<AnnuityInput> annuities, List<Application> applications) {}

  record Result(
      String name,
      int threads,
      int opsPerRep,
      int reps,
      List<Double> nsPerOp,
      Double allocBytesPerOp, // null when the runtime cannot attribute allocations
      String checksum) {

    Result withChecksum(String value) {
      return new Result(name, threads, opsPerRep, reps, nsPerOp, allocBytesPerOp, value);
    }
  }

  private static volatile Object sink; // keeps results observable, so the JIT cannot drop the work

  private static final com.sun.management.ThreadMXBean THREADS =
      (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();

  private Bench() {}

  public static void main(String[] args) throws Exception {
    var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    var input = parse(reader.lines().toList());
    var config = input.config();
    var annuities = input.annuities();
    var apps = input.applications();
    var programs = Mortgage.DEFAULT_PROGRAMS;
    var single = annuities.subList(0, 1);

    Supplier<Object> offersRep =
        () -> {
          Object last = BigDecimal.ZERO;
          for (var app : apps) {
            last = offers(app, programs).getLast().loanAmount();
          }
          return last;
        };

    var results = new ArrayList<Result>();
    results.add(
        measure(config, "annuity_single", 1, () -> annuityRep(single))
            .withChecksum(annuityChecksum(single)));
    results.add(
        measure(config, "annuity_batch", annuities.size(), () -> annuityRep(annuities))
            .withChecksum(annuityChecksum(annuities)));
    results.add(
        measure(config, "offers_batch", apps.size(), offersRep)
            .withChecksum(offersChecksum(apps, programs)));
    results.add(
        measureParallel(config, "offers_parallel", apps.size(), offersRep)
            .withChecksum(results.get(2).checksum()));

    var runtime =
        System.getProperty("java.vm.name")
            + " "
            + System.getProperty("java.runtime.version")
            + " (Java "
            + Runtime.version().feature()
            + ") "
            + System.getProperty("os.name")
            + "/"
            + System.getProperty("os.arch");
    var gc =
        ManagementFactory.getGarbageCollectorMXBeans().stream()
            .map(bean -> bean.getName())
            .collect(Collectors.joining(", "));
    System.out.println(
        "{\"runtime\":"
            + json(runtime)
            + ",\"library\":\"java.math.BigDecimal (arbitrary precision, JDK)\""
            + ",\"cpus\":"
            + Runtime.getRuntime().availableProcessors()
            + ",\"gc\":"
            + json(gc)
            + ",\"workloads\":["
            + results.stream().map(Bench::toJson).collect(Collectors.joining(","))
            + "],\"sink\":"
            + json(String.valueOf(sink))
            + "}");
  }

  private static Object annuityRep(List<AnnuityInput> inputs) {
    Object last = BigDecimal.ZERO;
    for (var i : inputs) {
      last = Annuity.payment(i.principal(), i.rate(), i.months()).monthly();
    }
    return last;
  }

  private static List<Offer> offers(Application app, List<BankProgram> programs) {
    return switch (Mortgage.calculate(app, programs)) {
      case Validated.Valid(var offers) -> offers;
      case Validated.Invalid(var errors) ->
          throw new IllegalArgumentException("invalid application " + app + ": " + errors);
    };
  }

  /** Warms up, calibrates the repetitions per sample and records ns/op per sample. */
  static Result measure(Config cfg, String name, int opsPerRep, Supplier<Object> rep) {
    var warmupEnd = System.nanoTime() + (long) (cfg.warmupSeconds() * 1e9);
    while (System.nanoTime() < warmupEnd) {
      sink = rep.get();
    }
    IntToDoubleFunction time =
        n -> {
          var start = System.nanoTime();
          for (var i = 0; i < n; i++) {
            sink = rep.get();
          }
          return (System.nanoTime() - start) / 1e6;
        };
    var reps = calibrate(cfg, time);
    var allocated = 0L;
    var nsPerOp = new ArrayList<Double>();
    for (var sample = 0; sample < cfg.samples(); sample++) {
      var before = THREADS.getCurrentThreadAllocatedBytes();
      var ms = time.applyAsDouble(reps);
      allocated += THREADS.getCurrentThreadAllocatedBytes() - before;
      nsPerOp.add(ms * 1e6 / ((double) reps * opsPerRep));
    }
    var allocPerOp = allocated / ((double) reps * opsPerRep * cfg.samples());
    return new Result(name, 1, opsPerRep, reps, nsPerOp, allocPerOp, "");
  }

  /**
   * Every thread runs the same repetitions at once; ns/op is wall-clock time over the operations of
   * all threads. The threads are a fixed pool of platform threads, one per requested core: the
   * standard way to spread CPU-bound work in Java (virtual threads are for blocking work).
   */
  static Result measureParallel(Config cfg, String name, int opsPerRep, Supplier<Object> rep)
      throws InterruptedException, ExecutionException {
    try (var executor = Executors.newFixedThreadPool(cfg.threads())) {
      var warmupEnd = System.nanoTime() + (long) (cfg.warmupSeconds() * 1e9);
      while (System.nanoTime() < warmupEnd) {
        run(executor, cfg.threads(), 1, rep);
      }
      IntToDoubleFunction time =
          n -> {
            try {
              return run(executor, cfg.threads(), n, rep);
            } catch (InterruptedException | ExecutionException e) {
              throw new IllegalStateException(e);
            }
          };
      var reps = calibrate(cfg, time);
      var nsPerOp = new ArrayList<Double>();
      for (var sample = 0; sample < cfg.samples(); sample++) {
        nsPerOp.add(time.applyAsDouble(reps) * 1e6 / ((double) reps * opsPerRep * cfg.threads()));
      }
      return new Result(name, cfg.threads(), opsPerRep, reps, nsPerOp, null, "");
    }
  }

  /** Runs {@code n} repetitions on each of {@code threads} threads and returns the elapsed ms. */
  private static double run(ExecutorService executor, int threads, int n, Supplier<Object> rep)
      throws InterruptedException, ExecutionException {
    Callable<Object> task =
        () -> {
          Object last = null; // each thread keeps its own result: no shared writes
          for (var i = 0; i < n; i++) {
            last = rep.get();
          }
          return last;
        };
    var start = System.nanoTime();
    var futures = executor.invokeAll(Collections.nCopies(threads, task));
    var elapsed = (System.nanoTime() - start) / 1e6;
    sink = futures.getFirst().get();
    return elapsed;
  }

  private static int calibrate(Config cfg, IntToDoubleFunction time) {
    var reps = 1;
    while (time.applyAsDouble(reps) < cfg.minSampleMs()) {
      reps *= 2;
    }
    return reps;
  }

  private static String annuityChecksum(List<AnnuityInput> inputs) {
    var monthly = BigDecimal.ZERO;
    var over = BigDecimal.ZERO;
    for (var i : inputs) {
      var p = Annuity.payment(i.principal(), i.rate(), i.months());
      monthly = monthly.add(p.monthly());
      over = over.add(p.overpayment());
    }
    return money(monthly) + "|" + money(over);
  }

  private static String offersChecksum(List<Application> apps, List<BankProgram> programs) {
    var monthly = BigDecimal.ZERO;
    var available = 0;
    var reasons = 0;
    for (var app : apps) {
      for (var offer : offers(app, programs)) {
        switch (offer) {
          case Offer.Available a -> {
            monthly = monthly.add(a.payment().monthly());
            available++;
          }
          case Offer.Unavailable u -> reasons += u.reasons().size();
        }
      }
    }
    return money(monthly) + "|" + available + "|" + reasons;
  }

  private static String money(BigDecimal value) {
    return value.setScale(Annuity.MONEY_SCALE).toPlainString();
  }

  private static Input parse(List<String> lines) {
    Config config = null;
    var annuities = new ArrayList<AnnuityInput>();
    var apps = new ArrayList<Application>();
    for (var line : lines) {
      var f = line.trim().split("\\s+");
      switch (f[0]) {
        case "config" ->
            config =
                new Config(
                    Double.parseDouble(f[1]),
                    Integer.parseInt(f[2]),
                    Double.parseDouble(f[3]),
                    Integer.parseInt(f[4]));
        case "annuity" ->
            annuities.add(
                new AnnuityInput(
                    new BigDecimal(f[1]), new BigDecimal(f[2]), Integer.parseInt(f[3])));
        case "application" ->
            apps.add(
                new Application(
                    new BigDecimal(f[1]),
                    new BigDecimal(f[2]),
                    Integer.parseInt(f[3]),
                    Arrays.stream(PropertyType.values())
                        .filter(type -> type.code().equals(f[4]))
                        .findFirst()
                        .orElseThrow(),
                    f[5].equals("1")));
        default -> {} // blank lines
      }
    }
    if (config == null || annuities.isEmpty() || apps.isEmpty()) {
      throw new IllegalArgumentException(
          "incomplete input: need config, annuity and application lines");
    }
    return new Input(config, annuities, apps);
  }

  private static String toJson(Result r) {
    return "{\"name\":"
        + json(r.name())
        + ",\"threads\":"
        + r.threads()
        + ",\"opsPerRep\":"
        + r.opsPerRep()
        + ",\"reps\":"
        + r.reps()
        + ",\"nsPerOp\":["
        + r.nsPerOp().stream().map(String::valueOf).collect(Collectors.joining(","))
        + "],\"allocBytesPerOp\":"
        + r.allocBytesPerOp()
        + ",\"checksum\":"
        + json(r.checksum())
        + "}";
  }

  private static String json(String s) {
    return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
  }
}
