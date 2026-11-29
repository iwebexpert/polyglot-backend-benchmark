package api

import (
	"encoding/json"

	"github.com/danielgtaylor/huma/v2"
	"github.com/shopspring/decimal"

	"mortgage-lab/internal/mortgage"
)

// This file is the API contract: the Go types the OpenAPI document is built from.

// ---------------------------------------------------------------------------
// Wire types.
//
// Decimals travel as JSON strings: JavaScript parses JSON numbers into binary
// floats, which cannot hold amounts like 0.1 exactly. Each type registers a
// named schema, so generated TypeScript and Zod get one reusable definition
// (Money, Percent, ...) instead of inline copies.
// ---------------------------------------------------------------------------

// MoneyInput is a non-negative amount sent by a client.
type MoneyInput struct{ decimal.Decimal }

func (MoneyInput) Schema(r huma.Registry) *huma.Schema {
	return component(r, "MoneyInput", &huma.Schema{
		Type:        huma.TypeString,
		Pattern:     `^\d{1,12}(\.\d{1,2})?$`,
		Description: "Non-negative amount in US dollars: a decimal string with up to 12 integer and 2 fractional digits.",
		Examples:    []any{"500000.00"},
	})
}

// Money is an amount returned by the API, always with two fractional digits.
type Money struct{ decimal.Decimal }

func (m Money) MarshalJSON() ([]byte, error) {
	return json.Marshal(m.StringFixed(mortgage.MoneyScale))
}

func (Money) Schema(r huma.Registry) *huma.Schema {
	return component(r, "Money", &huma.Schema{
		Type:        huma.TypeString,
		Pattern:     `^-?\d+\.\d{2}$`,
		Description: "Amount in US dollars: a decimal string with exactly 2 fractional digits.",
		Examples:    []any{"2398.20"},
	})
}

// Percent is a percentage: "6.5" means 6.5%.
type Percent struct{ decimal.Decimal }

func (p Percent) MarshalJSON() ([]byte, error) { return json.Marshal(p.StringFixed(2)) }

func (Percent) Schema(r huma.Registry) *huma.Schema {
	return component(r, "Percent", &huma.Schema{
		Type:        huma.TypeString,
		Pattern:     `^\d{1,2}(\.\d{1,2})?$`,
		Description: "Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.",
		Examples:    []any{"6.00"},
	})
}

// PropertyType mirrors mortgage.PropertyType; the enum values come from the domain.
type PropertyType string

func (PropertyType) Schema(r huma.Registry) *huma.Schema {
	return component(r, "PropertyType", &huma.Schema{
		Type:        huma.TypeString,
		Enum:        enum(mortgage.PropertyTypes),
		Description: "`new_building` — primary market, `secondary` — resale.",
	})
}

// ReasonCode mirrors mortgage.ReasonCode; the enum values come from the domain.
type ReasonCode string

func (ReasonCode) Schema(r huma.Registry) *huma.Schema {
	return component(r, "ReasonCode", &huma.Schema{
		Type:        huma.TypeString,
		Enum:        enum(mortgage.ReasonCodes),
		Description: "Machine-readable reason why a program is unavailable.",
	})
}

// component registers s under #/components/schemas/{name} once and returns a reference to it.
func component(r huma.Registry, name string, s *huma.Schema) *huma.Schema {
	if _, ok := r.Map()[name]; !ok {
		s.PrecomputeMessages()
		r.Map()[name] = s
	}
	return &huma.Schema{Ref: "#/components/schemas/" + name}
}

func enum[T ~string](values []T) []any {
	out := make([]any, len(values))
	for i, v := range values {
		out[i] = string(v)
	}
	return out
}

// ---------------------------------------------------------------------------
// Programs.
// ---------------------------------------------------------------------------

type Program struct {
	ID                    string         `json:"id" example:"bank-a"`
	Name                  string         `json:"name" example:"Bank A"`
	AnnualRate            Percent        `json:"annualRate" doc:"Annual interest rate, %."`
	MinDownPaymentPercent Percent        `json:"minDownPaymentPercent" doc:"Minimum down payment, % of the property price." example:"20.00"`
	PropertyTypes         []PropertyType `json:"propertyTypes" doc:"Allowed property types; empty means any." example:"[\"new_building\"]"`
	FamilyProgramOnly     bool           `json:"familyProgramOnly" doc:"Only for borrowers who meet the family program conditions."`
}

type ProgramList struct {
	Programs []Program `json:"programs"`
}

type UpdateProgramRequest struct {
	AnnualRate            *Percent `json:"annualRate,omitempty" doc:"New annual interest rate, %. Must be greater than 0." example:"5.50"`
	MinDownPaymentPercent *Percent `json:"minDownPaymentPercent,omitempty" doc:"New minimum down payment, % of the property price." example:"15.00"`
}

// TransformSchema adds an object-level rule that has no struct tag:
// an empty patch is rejected.
func (UpdateProgramRequest) TransformSchema(_ huma.Registry, s *huma.Schema) *huma.Schema {
	s.MinProperties = new(1)
	return s
}

// ---------------------------------------------------------------------------
// Calculation.
// ---------------------------------------------------------------------------

type CalculateRequest struct {
	Price         MoneyInput   `json:"price" doc:"Property price. Must be greater than 0." example:"500000"`
	DownPayment   MoneyInput   `json:"downPayment" doc:"Down payment. Must be less than the price." example:"100000"`
	TermYears     int32        `json:"termYears" minimum:"5" maximum:"30" doc:"Loan term in years." example:"30"`
	PropertyType  PropertyType `json:"propertyType" example:"new_building"`
	FamilyProgram bool         `json:"familyProgram" doc:"The borrower meets the family mortgage program conditions." example:"true"`
}

type CalculateResponse struct {
	Offers []Offer `json:"offers" doc:"One offer per program, in program order."`
}

type Offer struct {
	ProgramID   string   `json:"programId" example:"bank-a"`
	ProgramName string   `json:"programName" example:"Bank A"`
	Available   bool     `json:"available"`
	AnnualRate  Percent  `json:"annualRate" doc:"Annual interest rate, %."`
	LoanAmount  Money    `json:"loanAmount" doc:"Price minus down payment." example:"400000.00"`
	Payment     *Payment `json:"payment,omitempty" doc:"Present only when the program is available."`
	Reasons     []Reason `json:"reasons" doc:"Why the program is unavailable; empty when available."`
}

type Payment struct {
	Monthly     Money `json:"monthly" doc:"Monthly annuity payment."`
	Total       Money `json:"total" doc:"Sum of all payments." example:"863352.00"`
	Overpayment Money `json:"overpayment" doc:"Total minus loan amount." example:"463352.00"`
}

type Reason struct {
	Code    ReasonCode `json:"code" example:"down_payment_too_low"`
	Message string     `json:"message" example:"down payment must be at least 30% of the price (3000000.00)"`
}

// ---------------------------------------------------------------------------
// Mapping between the contract and the domain.
// ---------------------------------------------------------------------------

func (r CalculateRequest) toDomain() mortgage.Application {
	return mortgage.Application{
		Price:         r.Price.Decimal,
		DownPayment:   r.DownPayment.Decimal,
		TermYears:     int(r.TermYears),
		PropertyType:  mortgage.PropertyType(r.PropertyType),
		FamilyProgram: r.FamilyProgram,
	}
}

func (r UpdateProgramRequest) toDomain() mortgage.TermsUpdate {
	var u mortgage.TermsUpdate
	if r.AnnualRate != nil {
		u.AnnualRate = &r.AnnualRate.Decimal
	}
	if r.MinDownPaymentPercent != nil {
		u.MinDownPaymentPercent = &r.MinDownPaymentPercent.Decimal
	}
	return u
}

func toProgram(p mortgage.Program) Program {
	types := make([]PropertyType, len(p.PropertyTypes))
	for i, t := range p.PropertyTypes {
		types[i] = PropertyType(t)
	}
	return Program{
		ID:                    p.ID,
		Name:                  p.Name,
		AnnualRate:            Percent{p.AnnualRate},
		MinDownPaymentPercent: Percent{p.MinDownPaymentPercent},
		PropertyTypes:         types,
		FamilyProgramOnly:     p.FamilyProgramOnly,
	}
}

func toOffer(o mortgage.Offer) Offer {
	reasons := make([]Reason, len(o.Reasons)) // never nil: encodes as [] rather than null
	for i, r := range o.Reasons {
		reasons[i] = Reason{Code: ReasonCode(r.Code), Message: r.Message}
	}
	offer := Offer{
		ProgramID:   o.Program.ID,
		ProgramName: o.Program.Name,
		Available:   o.Available(),
		AnnualRate:  Percent{o.Program.AnnualRate},
		LoanAmount:  Money{o.LoanAmount},
		Reasons:     reasons,
	}
	if o.Payment != nil {
		offer.Payment = &Payment{
			Monthly:     Money{o.Payment.Monthly},
			Total:       Money{o.Payment.Total},
			Overpayment: Money{o.Payment.Overpayment},
		}
	}
	return offer
}
