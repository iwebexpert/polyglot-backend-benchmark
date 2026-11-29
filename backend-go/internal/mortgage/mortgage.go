// Package mortgage is the mortgage domain: programs, input validation,
// eligibility rules and annuity math. It knows nothing about HTTP or storage.
package mortgage

import "github.com/shopspring/decimal"

// PropertyType is the kind of property being bought.
type PropertyType string

const (
	NewBuilding PropertyType = "new_building"
	Secondary   PropertyType = "secondary"
)

// PropertyTypes lists every valid property type. The API enum is built from it.
var PropertyTypes = []PropertyType{NewBuilding, Secondary}

// Loan term limits, in years.
const (
	MinTermYears = 5
	MaxTermYears = 30
)

// Application is what a borrower submits to get offers.
type Application struct {
	Price         decimal.Decimal
	DownPayment   decimal.Decimal
	TermYears     int
	PropertyType  PropertyType
	FamilyProgram bool // the borrower meets the family mortgage program conditions
}

// Program is a bank mortgage program. Percent values are plain numbers: 6 means 6%.
type Program struct {
	ID                    string
	Name                  string
	AnnualRate            decimal.Decimal
	MinDownPaymentPercent decimal.Decimal
	PropertyTypes         []PropertyType // allowed property types; empty means any
	FamilyProgramOnly     bool
}

// TermsUpdate holds program terms to change; nil fields stay as they are.
type TermsUpdate struct {
	AnnualRate            *decimal.Decimal
	MinDownPaymentPercent *decimal.Decimal
}

// WithTerms returns a copy of the program with the update applied, or a
// ValidationError if the resulting terms are invalid.
func (p Program) WithTerms(u TermsUpdate) (Program, error) {
	if u.AnnualRate != nil {
		p.AnnualRate = *u.AnnualRate
	}
	if u.MinDownPaymentPercent != nil {
		p.MinDownPaymentPercent = *u.MinDownPaymentPercent
	}
	if err := p.Validate(); err != nil {
		return Program{}, err
	}
	return p, nil
}

// Offer is the outcome of matching an application against one program.
type Offer struct {
	Program    Program
	LoanAmount decimal.Decimal
	Payment    *Payment // nil when the program is unavailable
	Reasons    []Reason // why the program is unavailable; empty when available
}

// Available reports whether the program can be offered.
func (o Offer) Available() bool { return len(o.Reasons) == 0 }

// DefaultPrograms returns the fictional programs the service starts with.
func DefaultPrograms() []Program {
	return []Program{
		{
			ID: "bank-a", Name: "Bank A",
			AnnualRate: decimal.NewFromInt(6), MinDownPaymentPercent: decimal.NewFromInt(20),
			PropertyTypes: []PropertyType{NewBuilding}, FamilyProgramOnly: true,
		},
		{
			ID: "bank-b", Name: "Bank B",
			AnnualRate: decimal.NewFromInt(12), MinDownPaymentPercent: decimal.NewFromInt(30),
		},
		{
			ID: "bank-c", Name: "Bank C",
			AnnualRate: decimal.NewFromInt(14), MinDownPaymentPercent: decimal.NewFromInt(15),
		},
	}
}

// Calculate validates the application and builds an offer for every program.
//
// Invalid input is an error (ValidationError). An unavailable program is not:
// it is an offer with reasons and without a payment.
func Calculate(app Application, programs []Program) ([]Offer, error) {
	if err := app.Validate(); err != nil {
		return nil, err
	}

	loan := app.Price.Sub(app.DownPayment)
	offers := make([]Offer, 0, len(programs))
	for _, p := range programs {
		offer := Offer{Program: p, LoanAmount: loan, Reasons: CheckEligibility(p, app)}
		if offer.Available() {
			payment, err := AnnuityPayment(loan, p.AnnualRate, app.TermYears*12)
			if err != nil {
				return nil, err
			}
			offer.Payment = &payment
		}
		offers = append(offers, offer)
	}
	return offers, nil
}
