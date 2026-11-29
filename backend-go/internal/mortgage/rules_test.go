package mortgage

import (
	"errors"
	"slices"
	"testing"
)

func validApplication() Application {
	return Application{
		Price:         dec("10000000"),
		DownPayment:   dec("2000000"),
		TermYears:     20,
		PropertyType:  NewBuilding,
		FamilyProgram: true,
	}
}

// invalidFields returns the fields reported by a ValidationError, in order.
func invalidFields(t *testing.T, err error) []string {
	t.Helper()
	if err == nil {
		return nil
	}
	var verr ValidationError
	if !errors.As(err, &verr) {
		t.Fatalf("expected ValidationError, got %T: %v", err, err)
	}
	fields := make([]string, len(verr))
	for i, fe := range verr {
		fields[i] = fe.Field
	}
	return fields
}

func TestApplicationValidate(t *testing.T) {
	tests := []struct {
		name   string
		modify func(*Application)
		want   []string // invalid fields; nil means valid
	}{
		{"valid", func(*Application) {}, nil},
		{"zero down payment", func(a *Application) { a.DownPayment = dec("0") }, nil},
		{"down payment one cent below price", func(a *Application) { a.DownPayment = dec("9999999.99") }, nil},
		{"term at lower bound", func(a *Application) { a.TermYears = MinTermYears }, nil},
		{"term at upper bound", func(a *Application) { a.TermYears = MaxTermYears }, nil},

		{"term below lower bound", func(a *Application) { a.TermYears = MinTermYears - 1 }, []string{"termYears"}},
		{"term above upper bound", func(a *Application) { a.TermYears = MaxTermYears + 1 }, []string{"termYears"}},
		{"negative down payment", func(a *Application) { a.DownPayment = dec("-0.01") }, []string{"downPayment"}},
		{"down payment equal to price", func(a *Application) { a.DownPayment = a.Price }, []string{"downPayment"}},
		{"unknown property type", func(a *Application) { a.PropertyType = "villa" }, []string{"propertyType"}},
		// Price 0 also makes the down payment not less than the price: both are reported.
		{"zero price", func(a *Application) { a.Price = dec("0") }, []string{"price", "downPayment"}},
		{"every violation is reported", func(a *Application) {
			a.Price, a.DownPayment, a.TermYears, a.PropertyType = dec("-1"), dec("-2"), 0, ""
		}, []string{"price", "downPayment", "termYears", "propertyType"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := validApplication()
			tt.modify(&app)
			if got := invalidFields(t, app.Validate()); !slices.Equal(got, tt.want) {
				t.Errorf("invalid fields = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestEligibilityRules(t *testing.T) {
	program := Program{
		MinDownPaymentPercent: dec("20"),
		PropertyTypes:         []PropertyType{NewBuilding},
		FamilyProgramOnly:     true,
	}
	tests := []struct {
		name    string
		rule    Rule
		program func(*Program)
		app     func(*Application)
		want    ReasonCode // empty means the rule passes
	}{
		{"down payment exactly at minimum", minDownPayment, nil, nil, ""},
		{"down payment one cent below minimum", minDownPayment, nil,
			func(a *Application) { a.DownPayment = dec("1999999.99") }, ReasonDownPaymentTooLow},
		{"fractional minimum, just enough", minDownPayment,
			func(p *Program) { p.MinDownPaymentPercent = dec("15.5") },
			func(a *Application) { a.Price, a.DownPayment = dec("1234567.89"), dec("191358.03") }, ""},
		{"fractional minimum, one cent short", minDownPayment,
			func(p *Program) { p.MinDownPaymentPercent = dec("15.5") },
			func(a *Application) { a.Price, a.DownPayment = dec("1234567.89"), dec("191358.02") }, ReasonDownPaymentTooLow},

		{"allowed property type", allowedPropertyType, nil, nil, ""},
		{"disallowed property type", allowedPropertyType, nil,
			func(a *Application) { a.PropertyType = Secondary }, ReasonPropertyTypeNotAllowed},
		{"empty list allows any type", allowedPropertyType,
			func(p *Program) { p.PropertyTypes = nil },
			func(a *Application) { a.PropertyType = Secondary }, ""},

		{"family program met", familyProgramOnly, nil, nil, ""},
		{"family program not met", familyProgramOnly, nil,
			func(a *Application) { a.FamilyProgram = false }, ReasonFamilyProgramRequired},
		{"family program not required", familyProgramOnly,
			func(p *Program) { p.FamilyProgramOnly = false },
			func(a *Application) { a.FamilyProgram = false }, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p, app := program, validApplication()
			if tt.program != nil {
				tt.program(&p)
			}
			if tt.app != nil {
				tt.app(&app)
			}
			var got ReasonCode
			if r := tt.rule(p, app); r != nil {
				got = r.Code
			}
			if got != tt.want {
				t.Errorf("reason = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestCheckEligibilityReportsEveryReason(t *testing.T) {
	bankA := DefaultPrograms()[0]
	app := validApplication()
	app.DownPayment, app.PropertyType, app.FamilyProgram = dec("1000000"), Secondary, false

	var got []ReasonCode
	for _, r := range CheckEligibility(bankA, app) {
		got = append(got, r.Code)
	}
	want := []ReasonCode{ReasonDownPaymentTooLow, ReasonPropertyTypeNotAllowed, ReasonFamilyProgramRequired}
	if !slices.Equal(got, want) {
		t.Errorf("reasons = %v, want %v", got, want)
	}
}

func TestDownPaymentReasonMessage(t *testing.T) {
	app := validApplication()
	app.DownPayment = dec("1000000")
	r := minDownPayment(Program{MinDownPaymentPercent: dec("30")}, app)
	want := "down payment must be at least 30% of the price (3000000.00)"
	if r == nil || r.Message != want {
		t.Errorf("reason = %+v, want message %q", r, want)
	}
}
