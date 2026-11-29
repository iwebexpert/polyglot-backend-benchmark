package mortgage

import (
	"fmt"

	"github.com/shopspring/decimal"
)

// Rounding policy, kept in one place:
//
//   - Money is rounded once, at the end, to MoneyScale digits, half away from
//     zero (commercial rounding).
//   - Non-terminating intermediate values (monthly rate, growth factor) keep
//     intermediateScale fractional digits. The resulting error is many orders
//     of magnitude below one cent.
//   - Only operations with explicit precision are used (DivRound, Round).
//     Decimal.Div is avoided: it depends on the mutable global
//     decimal.DivisionPrecision.
const (
	MoneyScale        = 2
	intermediateScale = 20
	maxMonths         = MaxTermYears * 12
)

var (
	one = decimal.NewFromInt(1)
	// 12 months × 100%: turns an annual rate in percent into a monthly fraction.
	monthlyRateDivisor = decimal.NewFromInt(1200)
)

// Payment holds the figures of an annuity loan.
type Payment struct {
	Monthly     decimal.Decimal // fixed monthly payment
	Total       decimal.Decimal // Monthly × number of months
	Overpayment decimal.Decimal // Total − principal
}

// AnnuityPayment calculates a fixed monthly payment
//
//	A = P × r × (1+r)^n / ((1+r)^n − 1),  where r = annual rate / 12 / 100,
//
// and A = P / n for a zero rate. Total is A × n: the last-payment adjustment
// of a real repayment schedule is out of scope.
func AnnuityPayment(principal, annualRatePercent decimal.Decimal, months int) (Payment, error) {
	if months < 1 || months > maxMonths {
		return Payment{}, fmt.Errorf("months must be within 1..%d, got %d", maxMonths, months)
	}

	n := decimal.NewFromInt(int64(months))
	r := annualRatePercent.DivRound(monthlyRateDivisor, intermediateScale)

	var monthly decimal.Decimal
	if r.IsZero() {
		monthly = principal.DivRound(n, MoneyScale)
	} else {
		growth, err := one.Add(r).PowInt32(int32(months)) // exact for positive powers
		if err != nil {
			return Payment{}, err
		}
		growth = growth.Round(intermediateScale)
		monthly = principal.Mul(r).Mul(growth).DivRound(growth.Sub(one), MoneyScale)
	}

	total := monthly.Mul(n)
	return Payment{Monthly: monthly, Total: total, Overpayment: total.Sub(principal)}, nil
}
