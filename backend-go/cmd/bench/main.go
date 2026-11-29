// Command bench measures the domain calculations in-process, without HTTP.
//
// It reads a workload from stdin and prints one JSON document to stdout. The same
// protocol is implemented for all eight backends; see benchmarks/README.md.
//
//	config <warmupSeconds> <samples> <minSampleMs> <threads>
//	annuity <principal> <annualRatePercent> <months>
//	application <price> <downPayment> <termYears> <propertyType> <familyProgram 0|1>
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/shopspring/decimal"

	"mortgage-lab/internal/mortgage"
)

type config struct {
	warmup    time.Duration
	samples   int
	minSample time.Duration
	threads   int
}

type annuityInput struct {
	principal, rate decimal.Decimal
	months          int
}

type result struct {
	Name            string    `json:"name"`
	Threads         int       `json:"threads"`
	OpsPerRep       int       `json:"opsPerRep"`
	Reps            int       `json:"reps"`
	NsPerOp         []float64 `json:"nsPerOp"`
	AllocBytesPerOp *float64  `json:"allocBytesPerOp"`
	Checksum        string    `json:"checksum"`
}

// sink keeps results observable, so the compiler cannot drop the work.
var sink decimal.Decimal

func main() {
	cfg, annuities, apps := parse()
	programs := mortgage.DefaultPrograms()

	single := annuities[:1]
	results := []result{
		measure(cfg, "annuity_single", 1, func() decimal.Decimal { return annuityRep(single) }),
		measure(cfg, "annuity_batch", len(annuities), func() decimal.Decimal { return annuityRep(annuities) }),
		measure(cfg, "offers_batch", len(apps), func() decimal.Decimal { return offersRep(apps, programs) }),
		measureParallel(cfg, "offers_parallel", len(apps), func() decimal.Decimal { return offersRep(apps, programs) }),
	}
	results[0].Checksum = annuityChecksum(single)
	results[1].Checksum = annuityChecksum(annuities)
	results[2].Checksum = offersChecksum(apps, programs)
	results[3].Checksum = results[2].Checksum

	out := map[string]any{
		"runtime":   runtime.Version() + " " + runtime.GOOS + "/" + runtime.GOARCH,
		"library":   "github.com/shopspring/decimal v1.6.0",
		"cpus":      runtime.GOMAXPROCS(0),
		"workloads": results,
		"sink":      sink.String(),
	}
	enc := json.NewEncoder(os.Stdout)
	if err := enc.Encode(out); err != nil {
		fail(err)
	}
}

func annuityRep(inputs []annuityInput) (last decimal.Decimal) {
	for _, in := range inputs {
		p, err := mortgage.AnnuityPayment(in.principal, in.rate, in.months)
		if err != nil {
			fail(err)
		}
		last = p.Monthly
	}
	return last
}

func offersRep(apps []mortgage.Application, programs []mortgage.Program) (last decimal.Decimal) {
	for _, app := range apps {
		offers, err := mortgage.Calculate(app, programs)
		if err != nil {
			fail(err)
		}
		last = offers[len(offers)-1].LoanAmount
	}
	return last
}

// measure warms up, calibrates the repetitions per sample and records ns/op per sample.
func measure(cfg config, name string, opsPerRep int, rep func() decimal.Decimal) result {
	for start := time.Now(); time.Since(start) < cfg.warmup; {
		sink = rep()
	}
	reps := calibrate(cfg, func(n int) time.Duration { return timeReps(n, rep) })
	r := result{Name: name, Threads: 1, OpsPerRep: opsPerRep, Reps: reps}
	var allocTotal, opsTotal float64
	for range cfg.samples {
		var before, after runtime.MemStats
		runtime.ReadMemStats(&before)
		elapsed := timeReps(reps, rep)
		runtime.ReadMemStats(&after)
		ops := float64(reps * opsPerRep)
		r.NsPerOp = append(r.NsPerOp, float64(elapsed.Nanoseconds())/ops)
		allocTotal += float64(after.TotalAlloc - before.TotalAlloc)
		opsTotal += ops
	}
	perOp := allocTotal / opsTotal
	r.AllocBytesPerOp = &perOp
	return r
}

// measureParallel runs the same repetitions on every thread at once; ns/op is
// wall-clock time divided by the operations of all threads (inverse throughput).
func measureParallel(cfg config, name string, opsPerRep int, rep func() decimal.Decimal) result {
	run := func(n int) time.Duration {
		var wg sync.WaitGroup
		last := make([]decimal.Decimal, cfg.threads) // one slot per goroutine: no shared writes
		start := time.Now()
		for t := range cfg.threads {
			wg.Go(func() {
				for range n {
					last[t] = rep()
				}
			})
		}
		wg.Wait()
		elapsed := time.Since(start)
		sink = last[0]
		return elapsed
	}
	for start := time.Now(); time.Since(start) < cfg.warmup; {
		run(1)
	}
	reps := calibrate(cfg, run)
	r := result{Name: name, Threads: cfg.threads, OpsPerRep: opsPerRep, Reps: reps}
	for range cfg.samples {
		elapsed := run(reps)
		r.NsPerOp = append(r.NsPerOp, float64(elapsed.Nanoseconds())/float64(reps*opsPerRep*cfg.threads))
	}
	return r
}

func calibrate(cfg config, run func(int) time.Duration) int {
	reps := 1
	for run(reps) < cfg.minSample {
		reps *= 2
	}
	return reps
}

func timeReps(n int, rep func() decimal.Decimal) time.Duration {
	start := time.Now()
	for range n {
		sink = rep()
	}
	return time.Since(start)
}

func annuityChecksum(inputs []annuityInput) string {
	monthly, over := decimal.Zero, decimal.Zero
	for _, in := range inputs {
		p, err := mortgage.AnnuityPayment(in.principal, in.rate, in.months)
		if err != nil {
			fail(err)
		}
		monthly, over = monthly.Add(p.Monthly), over.Add(p.Overpayment)
	}
	return monthly.StringFixed(2) + "|" + over.StringFixed(2)
}

func offersChecksum(apps []mortgage.Application, programs []mortgage.Program) string {
	monthly, available, reasons := decimal.Zero, 0, 0
	for _, app := range apps {
		offers, err := mortgage.Calculate(app, programs)
		if err != nil {
			fail(err)
		}
		for _, o := range offers {
			if o.Payment != nil {
				monthly = monthly.Add(o.Payment.Monthly)
				available++
			}
			reasons += len(o.Reasons)
		}
	}
	return fmt.Sprintf("%s|%d|%d", monthly.StringFixed(2), available, reasons)
}

func parse() (config, []annuityInput, []mortgage.Application) {
	var cfg config
	var annuities []annuityInput
	var apps []mortgage.Application
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		f := strings.Fields(scanner.Text())
		if len(f) == 0 {
			continue
		}
		switch f[0] {
		case "config":
			cfg = config{
				warmup:    time.Duration(atof(f[1]) * float64(time.Second)),
				samples:   atoi(f[2]),
				minSample: time.Duration(atof(f[3]) * float64(time.Millisecond)),
				threads:   atoi(f[4]),
			}
		case "annuity":
			annuities = append(annuities, annuityInput{dec(f[1]), dec(f[2]), atoi(f[3])})
		case "application":
			apps = append(apps, mortgage.Application{
				Price:         dec(f[1]),
				DownPayment:   dec(f[2]),
				TermYears:     atoi(f[3]),
				PropertyType:  mortgage.PropertyType(f[4]),
				FamilyProgram: f[5] == "1",
			})
		}
	}
	if err := scanner.Err(); err != nil {
		fail(err)
	}
	if cfg.samples == 0 || len(annuities) == 0 || len(apps) == 0 {
		fail(fmt.Errorf("incomplete input: need config, annuity and application lines"))
	}
	return cfg, annuities, apps
}

func dec(s string) decimal.Decimal { d, err := decimal.NewFromString(s); check(err); return d }
func atoi(s string) int            { n, err := strconv.Atoi(s); check(err); return n }
func atof(s string) float64        { n, err := strconv.ParseFloat(s, 64); check(err); return n }
func check(err error) {
	if err != nil {
		fail(err)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "bench:", err)
	os.Exit(1)
}
