// In-process benchmark of the domain calculations, without HTTP.
//
// Reads a workload from stdin and prints one JSON document to stdout. The same
// protocol is implemented for all eight backends; see benchmarks/README.md.
//
//   config <warmupSeconds> <samples> <minSampleMs> <threads>
//   annuity <principal> <annualRatePercent> <months>
//   application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;
using MortgageLab.Domain;

var (config, annuities, apps) = Input.Parse(Console.In);
var programs = Mortgage.DefaultPrograms;
var single = annuities[..1];

decimal AnnuityRep(AnnuityInput[] inputs)
{
    var last = 0m;
    foreach (var i in inputs) last = Annuity.Calculate(i.Principal, i.Rate, i.Months).Monthly;
    return last;
}

decimal OffersRep()
{
    var last = 0m;
    foreach (var app in apps) last = Mortgage.Calculate(app, programs)[^1].LoanAmount;
    return last;
}

var results = new List<Result>
{
    Bench.Measure(config, "annuity_single", 1, () => AnnuityRep(single)) with { Checksum = Checksums.Annuity(single) },
    Bench.Measure(config, "annuity_batch", annuities.Length, () => AnnuityRep(annuities)) with { Checksum = Checksums.Annuity(annuities) },
    Bench.Measure(config, "offers_batch", apps.Length, OffersRep) with { Checksum = Checksums.Offers(apps, programs) },
};
results.Add(Bench.MeasureParallel(config, "offers_parallel", apps.Length, OffersRep) with { Checksum = results[2].Checksum });

Console.WriteLine(JsonSerializer.Serialize(new
{
    runtime = $"{RuntimeInformation.FrameworkDescription} {RuntimeInformation.RuntimeIdentifier}",
    library = "System.Decimal (96-bit, built in)",
    cpus = Environment.ProcessorCount,
    gc = System.Runtime.GCSettings.IsServerGC ? "server" : "workstation",
    workloads = results,
    sink = Bench.Sink.ToString(CultureInfo.InvariantCulture),
}, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase }));

record Config(double WarmupSeconds, int Samples, double MinSampleMs, int Threads);
record AnnuityInput(decimal Principal, decimal Rate, int Months);
record Result(string Name, int Threads, int OpsPerRep, int Reps, List<double> NsPerOp, double? AllocBytesPerOp, string Checksum = "");

static class Bench
{
    public static decimal Sink; // keeps results observable, so the JIT cannot drop the work

    /// <summary>Warms up, calibrates the repetitions per sample and records ns/op per sample.</summary>
    public static Result Measure(Config cfg, string name, int opsPerRep, Func<decimal> rep)
    {
        for (var sw = Stopwatch.StartNew(); sw.Elapsed.TotalSeconds < cfg.WarmupSeconds;) Sink = rep();
        double Time(int n)
        {
            var sw = Stopwatch.StartNew();
            for (var i = 0; i < n; i++) Sink = rep();
            return sw.Elapsed.TotalMilliseconds;
        }
        var reps = Calibrate(cfg, Time);
        var nsPerOp = new List<double>();
        long allocated = 0;
        for (var s = 0; s < cfg.Samples; s++)
        {
            var before = GC.GetAllocatedBytesForCurrentThread();
            nsPerOp.Add(Time(reps) * 1e6 / ((double)reps * opsPerRep));
            allocated += GC.GetAllocatedBytesForCurrentThread() - before;
        }
        return new Result(name, 1, opsPerRep, reps, nsPerOp, allocated / ((double)reps * opsPerRep * cfg.Samples));
    }

    /// <summary>Every thread runs the same repetitions at once; ns/op is wall-clock time over the operations of all threads.</summary>
    public static Result MeasureParallel(Config cfg, string name, int opsPerRep, Func<decimal> rep)
    {
        double Run(int n)
        {
            var last = new decimal[cfg.Threads]; // one slot per thread: no shared writes
            var threads = Enumerable.Range(0, cfg.Threads)
                .Select(t => new Thread(() => { for (var i = 0; i < n; i++) last[t] = rep(); }))
                .ToList();
            var sw = Stopwatch.StartNew();
            threads.ForEach(t => t.Start());
            threads.ForEach(t => t.Join());
            var elapsed = sw.Elapsed.TotalMilliseconds;
            Sink = last[0];
            return elapsed;
        }
        for (var sw = Stopwatch.StartNew(); sw.Elapsed.TotalSeconds < cfg.WarmupSeconds;) Run(1);
        var reps = Calibrate(cfg, Run);
        var nsPerOp = Enumerable.Range(0, cfg.Samples).Select(_ => Run(reps) * 1e6 / ((double)reps * opsPerRep * cfg.Threads)).ToList();
        return new Result(name, cfg.Threads, opsPerRep, reps, nsPerOp, null);
    }

    static int Calibrate(Config cfg, Func<int, double> time)
    {
        var reps = 1;
        while (time(reps) < cfg.MinSampleMs) reps *= 2;
        return reps;
    }
}

static class Checksums
{
    public static string Annuity(AnnuityInput[] inputs)
    {
        decimal monthly = 0, over = 0;
        foreach (var i in inputs)
        {
            var p = MortgageLab.Domain.Annuity.Calculate(i.Principal, i.Rate, i.Months);
            monthly += p.Monthly;
            over += p.Overpayment;
        }
        return $"{F2(monthly)}|{F2(over)}";
    }

    public static string Offers(Application[] apps, IEnumerable<BankProgram> programs)
    {
        decimal monthly = 0;
        int available = 0, reasons = 0;
        foreach (var app in apps)
        {
            foreach (var o in Mortgage.Calculate(app, programs))
            {
                if (o.Payment is { } p)
                {
                    monthly += p.Monthly;
                    available++;
                }
                reasons += o.Reasons.Length;
            }
        }
        return $"{F2(monthly)}|{available}|{reasons}";
    }

    static string F2(decimal value) => value.ToString("F2", CultureInfo.InvariantCulture);
}

static class Input
{
    public static (Config, AnnuityInput[], Application[]) Parse(TextReader reader)
    {
        Config? config = null;
        var annuities = new List<AnnuityInput>();
        var apps = new List<Application>();
        while (reader.ReadLine() is { } line)
        {
            var f = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            switch (f)
            {
                case ["config", var warmup, var samples, var minSample, var threads]:
                    config = new Config(Num(warmup), int.Parse(samples, CultureInfo.InvariantCulture), Num(minSample), int.Parse(threads, CultureInfo.InvariantCulture));
                    break;
                case ["annuity", var principal, var rate, var months]:
                    annuities.Add(new AnnuityInput(Dec(principal), Dec(rate), int.Parse(months, CultureInfo.InvariantCulture)));
                    break;
                case ["application", var price, var down, var term, var type, var family]:
                    apps.Add(new Application(Dec(price), Dec(down), int.Parse(term, CultureInfo.InvariantCulture),
                        Enum.GetValues<PropertyType>().First(t => t.Code == type), family == "1"));
                    break;
            }
        }
        if (config is null || annuities.Count == 0 || apps.Count == 0)
            throw new InvalidDataException("incomplete input: need config, annuity and application lines");
        return (config, annuities.ToArray(), apps.ToArray());
    }

    static decimal Dec(string s) => decimal.Parse(s, NumberStyles.Number, CultureInfo.InvariantCulture);
    static double Num(string s) => double.Parse(s, CultureInfo.InvariantCulture);
}
