package mortgage

import (
	"slices"
	"testing"
)

func TestCalculate(t *testing.T) {
	// 10M price, 2M (20%) down, new building, family program, 20 years.
	offers, err := Calculate(validApplication(), DefaultPrograms())
	if err != nil {
		t.Fatal(err)
	}

	want := []struct {
		id      string
		monthly string // empty means unavailable
		reasons []ReasonCode
	}{
		{"bank-a", "57314.48", nil},
		{"bank-b", "", []ReasonCode{ReasonDownPaymentTooLow}}, // needs 30%
		{"bank-c", "99481.66", nil},
	}
	if len(offers) != len(want) {
		t.Fatalf("got %d offers, want %d", len(offers), len(want))
	}
	for i, w := range want {
		o := offers[i]
		var reasons []ReasonCode
		for _, r := range o.Reasons {
			reasons = append(reasons, r.Code)
		}
		switch {
		case o.Program.ID != w.id:
			t.Errorf("offer %d: program %q, want %q", i, o.Program.ID, w.id)
		case !o.LoanAmount.Equal(dec("8000000")):
			t.Errorf("%s: loan amount %s, want 8000000", w.id, o.LoanAmount)
		case !slices.Equal(reasons, w.reasons):
			t.Errorf("%s: reasons %v, want %v", w.id, reasons, w.reasons)
		case w.monthly == "" && o.Payment != nil:
			t.Errorf("%s: unavailable program must not have a payment", w.id)
		case w.monthly != "" && (o.Payment == nil || !o.Payment.Monthly.Equal(dec(w.monthly))):
			t.Errorf("%s: payment %+v, want monthly %s", w.id, o.Payment, w.monthly)
		}
	}
}

func TestCalculateRejectsInvalidApplication(t *testing.T) {
	app := validApplication()
	app.DownPayment = app.Price
	offers, err := Calculate(app, DefaultPrograms())
	if got := invalidFields(t, err); !slices.Equal(got, []string{"downPayment"}) || offers != nil {
		t.Errorf("invalid fields = %v, offers = %v; want [downPayment] and no offers", got, offers)
	}
}

func TestProgramWithTerms(t *testing.T) {
	original := DefaultPrograms()[0]

	rate := dec("5.5")
	updated, err := original.WithTerms(TermsUpdate{AnnualRate: &rate})
	if err != nil {
		t.Fatal(err)
	}
	if !updated.AnnualRate.Equal(rate) || !updated.MinDownPaymentPercent.Equal(original.MinDownPaymentPercent) {
		t.Errorf("updated = %+v: want new rate and unchanged down payment", updated)
	}
	if !original.AnnualRate.Equal(dec("6")) {
		t.Error("WithTerms must not modify the original program")
	}

	zero, full := dec("0"), dec("100")
	_, err = original.WithTerms(TermsUpdate{AnnualRate: &zero, MinDownPaymentPercent: &full})
	if got := invalidFields(t, err); !slices.Equal(got, []string{"annualRate", "minDownPaymentPercent"}) {
		t.Errorf("invalid fields = %v", got)
	}
}
