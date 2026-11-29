package mortgage

import (
	"fmt"
	"slices"
	"strings"

	"github.com/shopspring/decimal"
)

var hundred = decimal.NewFromInt(100)

// ---------------------------------------------------------------------------
// Input validation: the input itself is wrong, the request must be rejected.
// ---------------------------------------------------------------------------

// FieldError describes one invalid input field.
type FieldError struct {
	Field   string // field name as API clients see it, e.g. "downPayment"; empty means the whole input
	Message string
	Value   any
}

// ValidationError lists every rule an input violates.
type ValidationError []FieldError

func (e ValidationError) Error() string {
	msgs := make([]string, len(e))
	for i, fe := range e {
		msgs[i] = fe.Field + ": " + fe.Message
	}
	return "validation failed: " + strings.Join(msgs, "; ")
}

// Check is one validation rule. It returns nil when the value passes.
type Check[T any] func(T) *FieldError

// validate runs all checks and reports every violation at once.
func validate[T any](v T, checks []Check[T]) error {
	var errs ValidationError
	for _, check := range checks {
		if fe := check(v); fe != nil {
			errs = append(errs, *fe)
		}
	}
	if len(errs) > 0 {
		return errs
	}
	return nil
}

var applicationChecks = []Check[Application]{
	pricePositive,
	downPaymentNotNegative,
	downPaymentBelowPrice,
	termWithinLimits,
	knownPropertyType,
}

// Validate checks the application. It does not trust any outer layer to have
// validated the input already.
func (a Application) Validate() error { return validate(a, applicationChecks) }

func pricePositive(a Application) *FieldError {
	if a.Price.IsPositive() {
		return nil
	}
	return &FieldError{Field: "price", Message: "must be greater than 0", Value: a.Price}
}

func downPaymentNotNegative(a Application) *FieldError {
	if !a.DownPayment.IsNegative() {
		return nil
	}
	return &FieldError{Field: "downPayment", Message: "must not be negative", Value: a.DownPayment}
}

func downPaymentBelowPrice(a Application) *FieldError {
	if a.DownPayment.LessThan(a.Price) {
		return nil
	}
	return &FieldError{Field: "downPayment", Message: "must be less than the property price", Value: a.DownPayment}
}

func termWithinLimits(a Application) *FieldError {
	if a.TermYears >= MinTermYears && a.TermYears <= MaxTermYears {
		return nil
	}
	msg := fmt.Sprintf("must be within %d..%d years", MinTermYears, MaxTermYears)
	return &FieldError{Field: "termYears", Message: msg, Value: a.TermYears}
}

func knownPropertyType(a Application) *FieldError {
	if slices.Contains(PropertyTypes, a.PropertyType) {
		return nil
	}
	return &FieldError{Field: "propertyType", Message: "unknown property type", Value: a.PropertyType}
}

var programChecks = []Check[Program]{
	annualRateInRange,
	minDownPaymentInRange,
}

// Validate checks the program terms.
func (p Program) Validate() error { return validate(p, programChecks) }

func annualRateInRange(p Program) *FieldError {
	if p.AnnualRate.IsPositive() && p.AnnualRate.LessThan(hundred) {
		return nil
	}
	return &FieldError{Field: "annualRate", Message: "must be greater than 0 and less than 100", Value: p.AnnualRate}
}

func minDownPaymentInRange(p Program) *FieldError {
	if !p.MinDownPaymentPercent.IsNegative() && p.MinDownPaymentPercent.LessThan(hundred) {
		return nil
	}
	return &FieldError{Field: "minDownPaymentPercent", Message: "must be at least 0 and less than 100", Value: p.MinDownPaymentPercent}
}

// ---------------------------------------------------------------------------
// Eligibility: the input is valid, but a particular program cannot be offered.
// ---------------------------------------------------------------------------

// ReasonCode says why a program is unavailable. Clients branch on codes;
// messages are for people.
type ReasonCode string

const (
	ReasonDownPaymentTooLow      ReasonCode = "down_payment_too_low"
	ReasonPropertyTypeNotAllowed ReasonCode = "property_type_not_allowed"
	ReasonFamilyProgramRequired  ReasonCode = "family_program_required"
)

// ReasonCodes lists every reason code. The API enum is built from it.
var ReasonCodes = []ReasonCode{
	ReasonDownPaymentTooLow,
	ReasonPropertyTypeNotAllowed,
	ReasonFamilyProgramRequired,
}

// Reason explains why a program is unavailable.
type Reason struct {
	Code    ReasonCode
	Message string
}

// Rule is one eligibility condition. It returns nil when the condition holds.
type Rule func(Program, Application) *Reason

var eligibilityRules = []Rule{
	minDownPayment,
	allowedPropertyType,
	familyProgramOnly,
}

// CheckEligibility returns every reason the program is unavailable for a
// valid application; an empty result means the program is available.
func CheckEligibility(p Program, app Application) []Reason {
	var reasons []Reason
	for _, rule := range eligibilityRules {
		if r := rule(p, app); r != nil {
			reasons = append(reasons, *r)
		}
	}
	return reasons
}

func minDownPayment(p Program, a Application) *Reason {
	// DownPayment / Price >= Min / 100, rewritten without division to stay exact.
	if a.DownPayment.Mul(hundred).GreaterThanOrEqual(a.Price.Mul(p.MinDownPaymentPercent)) {
		return nil
	}
	required := a.Price.Mul(p.MinDownPaymentPercent).Shift(-2).RoundCeil(MoneyScale)
	return &Reason{
		Code: ReasonDownPaymentTooLow,
		Message: fmt.Sprintf("down payment must be at least %s%% of the price (%s)",
			p.MinDownPaymentPercent, required.StringFixed(MoneyScale)),
	}
}

func allowedPropertyType(p Program, a Application) *Reason {
	if len(p.PropertyTypes) == 0 || slices.Contains(p.PropertyTypes, a.PropertyType) {
		return nil
	}
	allowed := make([]string, len(p.PropertyTypes))
	for i, t := range p.PropertyTypes {
		allowed[i] = string(t)
	}
	return &Reason{
		Code:    ReasonPropertyTypeNotAllowed,
		Message: "property type must be one of: " + strings.Join(allowed, ", "),
	}
}

func familyProgramOnly(p Program, a Application) *Reason {
	if !p.FamilyProgramOnly || a.FamilyProgram {
		return nil
	}
	return &Reason{Code: ReasonFamilyProgramRequired, Message: "available only to family program participants"}
}
