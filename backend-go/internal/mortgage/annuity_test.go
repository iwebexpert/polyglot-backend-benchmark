package mortgage

import (
	"testing"

	"github.com/shopspring/decimal"
)

func dec(s string) decimal.Decimal { return decimal.RequireFromString(s) }

// Expected values come from an independent implementation (Python decimal,
// 60 significant digits, ROUND_HALF_UP), not from this code.
func TestAnnuityPayment(t *testing.T) {
	tests := []struct {
		name                        string
		principal, rate             string
		months                      int
		monthly, total, overpayment string
	}{
		{"textbook 100k at 6% for 30y", "100000", "6", 360, "599.55", "215838.00", "115838.00"},
		{"8M at 6% for 20y", "8000000", "6", 240, "57314.48", "13755475.20", "5755475.20"},
		{"8M at 14% for 20y, non-terminating rate", "8000000", "14", 240, "99481.66", "23875598.40", "15875598.40"},
		{"7M at 12% for 30y", "7000000", "12", 360, "72002.88", "25921036.80", "18921036.80"},
		{"rounds up from .xx5066", "4250000", "14", 60, "98890.07", "5933404.20", "1683404.20"},
		{"tiny rate", "1000000", "0.01", 12, "83337.85", "1000054.20", "54.20"},
		{"zero rate", "1200000", "0", 120, "10000.00", "1200000.00", "0.00"},
		// 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding would give 1.66).
		{"exact tie rounds away from zero", "99.90", "0", 60, "1.67", "100.20", "0.30"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := AnnuityPayment(dec(tt.principal), dec(tt.rate), tt.months)
			if err != nil {
				t.Fatal(err)
			}
			for _, c := range []struct {
				field     string
				got, want decimal.Decimal
			}{
				{"monthly", got.Monthly, dec(tt.monthly)},
				{"total", got.Total, dec(tt.total)},
				{"overpayment", got.Overpayment, dec(tt.overpayment)},
			} {
				if !c.got.Equal(c.want) {
					t.Errorf("%s = %s, want %s", c.field, c.got, c.want)
				}
			}
		})
	}
}

func TestAnnuityPaymentRejectsInvalidMonths(t *testing.T) {
	for _, months := range []int{0, -1, maxMonths + 1} {
		if _, err := AnnuityPayment(dec("100000"), dec("6"), months); err == nil {
			t.Errorf("months=%d: expected an error", months)
		}
	}
}
