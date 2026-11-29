package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/humatest"

	"mortgage-lab/internal/mortgage"
	"mortgage-lab/internal/store"
)

func newTestAPI(t *testing.T) humatest.TestAPI {
	t.Helper()
	_, api := New(store.NewPrograms(mortgage.DefaultPrograms()))
	return humatest.Wrap(t, api)
}

// assertJSON compares the response with the expected status and JSON body,
// ignoring formatting and key order.
func assertJSON(t *testing.T, resp *httptest.ResponseRecorder, status int, want string) {
	t.Helper()
	if resp.Code != status {
		t.Fatalf("status = %d, want %d; body: %s", resp.Code, status, resp.Body)
	}
	var got, exp any
	if err := json.Unmarshal(resp.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(want), &exp); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, exp) {
		t.Errorf("body mismatch\n got: %s\nwant: %s", resp.Body, want)
	}
}

// errorLocations asserts a 422 response and returns the sorted error locations.
func errorLocations(t *testing.T, resp *httptest.ResponseRecorder) []string {
	t.Helper()
	if resp.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d, want 422; body: %s", resp.Code, resp.Body)
	}
	if ct := resp.Header().Get("Content-Type"); ct != "application/problem+json" {
		t.Errorf("Content-Type = %q, want application/problem+json", ct)
	}
	var body struct {
		Errors []struct{ Location string } `json:"errors"`
	}
	if err := json.Unmarshal(resp.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	var locations []string
	for _, e := range body.Errors {
		locations = append(locations, e.Location)
	}
	slices.Sort(locations)
	return locations
}

func validRequest() map[string]any {
	return map[string]any{
		"price":         "10000000",
		"downPayment":   "2000000",
		"termYears":     20,
		"propertyType":  "new_building",
		"familyProgram": true,
	}
}

func with(changes map[string]any) map[string]any {
	req := validRequest()
	for k, v := range changes {
		if v == nil {
			delete(req, k)
		} else {
			req[k] = v
		}
	}
	return req
}

func TestListPrograms(t *testing.T) {
	assertJSON(t, newTestAPI(t).Get("/api/programs"), http.StatusOK, `{"programs": [
		{"id": "bank-a", "name": "Bank A", "annualRate": "6.00", "minDownPaymentPercent": "20.00",
		 "propertyTypes": ["new_building"], "familyProgramOnly": true},
		{"id": "bank-b", "name": "Bank B", "annualRate": "12.00", "minDownPaymentPercent": "30.00",
		 "propertyTypes": [], "familyProgramOnly": false},
		{"id": "bank-c", "name": "Bank C", "annualRate": "14.00", "minDownPaymentPercent": "15.00",
		 "propertyTypes": [], "familyProgramOnly": false}
	]}`)
}

func TestCalculate(t *testing.T) {
	assertJSON(t, newTestAPI(t).Post("/api/calculate", validRequest()), http.StatusOK, `{"offers": [
		{"programId": "bank-a", "programName": "Bank A", "available": true, "annualRate": "6.00",
		 "loanAmount": "8000000.00", "reasons": [],
		 "payment": {"monthly": "57314.48", "total": "13755475.20", "overpayment": "5755475.20"}},
		{"programId": "bank-b", "programName": "Bank B", "available": false, "annualRate": "12.00",
		 "loanAmount": "8000000.00",
		 "reasons": [{"code": "down_payment_too_low",
		              "message": "down payment must be at least 30% of the price (3000000.00)"}]},
		{"programId": "bank-c", "programName": "Bank C", "available": true, "annualRate": "14.00",
		 "loanAmount": "8000000.00", "reasons": [],
		 "payment": {"monthly": "99481.66", "total": "23875598.40", "overpayment": "15875598.40"}}
	]}`)
}

func TestCalculateValidation(t *testing.T) {
	tests := []struct {
		name string
		body map[string]any
		want []string
	}{
		// Stage 1: structure, checked by Huma from the JSON Schema.
		{"term below minimum", with(map[string]any{"termYears": 4}), []string{"body.termYears"}},
		{"term above maximum", with(map[string]any{"termYears": 31}), []string{"body.termYears"}},
		{"unknown property type", with(map[string]any{"propertyType": "villa"}), []string{"body.propertyType"}},
		{"amount as JSON number", with(map[string]any{"price": 10000000}), []string{"body.price"}},
		{"negative amount", with(map[string]any{"downPayment": "-1"}), []string{"body.downPayment"}},
		{"three fractional digits", with(map[string]any{"price": "100.001"}), []string{"body.price"}},
		// Huma reports a missing property at its parent; the name is only in the message.
		{"missing field", with(map[string]any{"familyProgram": nil}), []string{"body"}},
		{"unknown field", with(map[string]any{"income": "1"}), []string{"body.income"}},
		{"several structural errors", with(map[string]any{"termYears": 3, "propertyType": "villa"}),
			[]string{"body.propertyType", "body.termYears"}},
		// Business rules run only on structurally valid input.
		{"structure is checked first", with(map[string]any{"termYears": 3, "downPayment": "20000000"}),
			[]string{"body.termYears"}},

		// Stage 2: business rules, checked by the Go domain code.
		{"zero price", with(map[string]any{"price": "0", "downPayment": "0"}),
			[]string{"body.downPayment", "body.price"}},
		{"down payment equal to price", with(map[string]any{"downPayment": "10000000"}),
			[]string{"body.downPayment"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := errorLocations(t, newTestAPI(t).Post("/api/calculate", tt.body))
			if !slices.Equal(got, tt.want) {
				t.Errorf("locations = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestBusinessErrorFormat(t *testing.T) {
	resp := newTestAPI(t).Post("/api/calculate", with(map[string]any{"downPayment": "10000000"}))
	assertJSON(t, resp, http.StatusUnprocessableEntity, `{
		"status": 422, "title": "Unprocessable Entity", "detail": "validation failed",
		"errors": [{"location": "body.downPayment", "message": "must be less than the property price", "value": "10000000"}]
	}`)
}

func TestUpdateProgram(t *testing.T) {
	api := newTestAPI(t)

	resp := api.Patch("/api/programs/bank-b", map[string]any{"annualRate": "5.5", "minDownPaymentPercent": "20"})
	assertJSON(t, resp, http.StatusOK, `{"id": "bank-b", "name": "Bank B", "annualRate": "5.50",
		"minDownPaymentPercent": "20.00", "propertyTypes": [], "familyProgramOnly": false}`)

	// The new terms apply to the next calculation: Bank B is now available at 5.5%.
	var calc CalculateResponse
	if err := json.Unmarshal(api.Post("/api/calculate", validRequest()).Body.Bytes(), &calc); err != nil {
		t.Fatal(err)
	}
	if b := calc.Offers[1]; !b.Available || b.AnnualRate.String() != "5.5" {
		t.Errorf("bank-b offer after update = %+v", b)
	}
}

func TestUpdateProgramErrors(t *testing.T) {
	api := newTestAPI(t)

	if resp := api.Patch("/api/programs/missing", map[string]any{"annualRate": "5"}); resp.Code != http.StatusNotFound {
		t.Errorf("unknown program: status = %d, want 404", resp.Code)
	}

	tests := []struct {
		name string
		body map[string]any
		want []string
	}{
		{"empty patch", map[string]any{}, []string{"body"}},
		{"rate out of pattern range", map[string]any{"annualRate": "100"}, []string{"body.annualRate"}},
		{"rate as JSON number", map[string]any{"annualRate": 5}, []string{"body.annualRate"}},
		{"zero rate (business rule)", map[string]any{"annualRate": "0"}, []string{"body.annualRate"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := errorLocations(t, api.Patch("/api/programs/bank-a", tt.body)); !slices.Equal(got, tt.want) {
				t.Errorf("locations = %v, want %v", got, tt.want)
			}
		})
	}
}

// Real responses must conform to the documented response schemas.
func TestResponsesMatchDocumentedSchemas(t *testing.T) {
	api := newTestAPI(t)
	registry := api.OpenAPI().Components.Schemas
	for _, c := range []struct {
		schema string
		resp   *httptest.ResponseRecorder
	}{
		{"ProgramList", api.Get("/api/programs")},
		{"CalculateResponse", api.Post("/api/calculate", validRequest())},
		{"CalculateResponse", api.Post("/api/calculate", with(map[string]any{"downPayment": "0", "propertyType": "secondary"}))},
		{"Program", api.Patch("/api/programs/bank-c", map[string]any{"annualRate": "9.99"})},
		{"ErrorModel", api.Post("/api/calculate", with(map[string]any{"downPayment": "10000000"}))},
		{"ErrorModel", api.Patch("/api/programs/missing", map[string]any{"annualRate": "5"})},
	} {
		var body any
		if err := json.Unmarshal(c.resp.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		res := &huma.ValidateResult{}
		huma.Validate(registry, registry.Map()[c.schema], huma.NewPathBuffer(nil, 0), huma.ModeReadFromServer, body, res)
		for _, err := range res.Errors {
			t.Errorf("%s: %v", c.schema, err)
		}
	}
}

func TestDocsAreServed(t *testing.T) {
	api := newTestAPI(t)
	for path, contentType := range map[string]string{
		"/docs":         "text/html",
		"/openapi.json": "application/openapi+json",
		"/openapi.yaml": "application/openapi+yaml",
	} {
		resp := api.Get(path)
		if resp.Code != http.StatusOK || !strings.HasPrefix(resp.Header().Get("Content-Type"), contentType) {
			t.Errorf("GET %s: status %d, Content-Type %q", path, resp.Code, resp.Header().Get("Content-Type"))
		}
	}
}

// The committed contract must match the Go code; regenerate it with `make openapi`.
func TestOpenAPIFileIsUpToDate(t *testing.T) {
	_, api := New(store.NewPrograms(nil))
	generated, err := api.OpenAPI().YAML()
	if err != nil {
		t.Fatal(err)
	}
	committed, err := os.ReadFile("../../openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(generated, committed) {
		t.Error("openapi.yaml is out of date: run `make openapi`")
	}
}

// Struct tags cannot reference Go constants, so this guards the duplicated limits.
func TestSchemaLimitsMatchDomain(t *testing.T) {
	_, api := New(store.NewPrograms(nil))
	term := api.OpenAPI().Components.Schemas.Map()["CalculateRequest"].Properties["termYears"]
	if *term.Minimum != mortgage.MinTermYears || *term.Maximum != mortgage.MaxTermYears {
		t.Errorf("termYears schema range %v..%v, domain range %d..%d",
			*term.Minimum, *term.Maximum, mortgage.MinTermYears, mortgage.MaxTermYears)
	}
}
