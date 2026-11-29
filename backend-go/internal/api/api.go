// Package api exposes the mortgage domain over HTTP: Chi routes, Huma
// operations, validation errors and the generated OpenAPI document.
package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"mortgage-lab/internal/mortgage"
	"mortgage-lab/internal/store"
)

func init() {
	// Go encodes nil slices as null. Handlers never return nil slices, so
	// arrays are documented as non-nullable: `T[]`, not `T[] | null` in TypeScript.
	huma.DefaultArrayNullable = false
}

// New builds the HTTP handler and the Huma API that describes it.
func New(programs *store.Programs) (http.Handler, huma.API) {
	router := chi.NewMux()
	router.Use(middleware.Recoverer)

	cfg := huma.DefaultConfig("Mortgage Lab API", "0.1.0")
	cfg.Info.Description = "Experimental mortgage calculator. All bank programs are fictional."
	cfg.DocsRenderer = huma.DocsRendererScalar
	// Keep the docs self-contained: no AI agent, telemetry or hosted-service toolbar.
	cfg.DocsRendererConfig = map[string]any{
		"agent":              map[string]any{"disabled": true},
		"telemetry":          false,
		"showDeveloperTools": "never",
	}
	cfg.CreateHooks = nil // no `$schema` field in responses: keeps generated types clean
	api := humachi.New(router, cfg)

	h := &handlers{programs: programs}

	huma.Register(api, huma.Operation{
		OperationID: "list-programs",
		Method:      http.MethodGet,
		Path:        "/api/programs",
		Summary:     "List bank programs",
		Description: "Returns all bank programs with their current terms and eligibility conditions.",
		Tags:        []string{"Programs"},
	}, h.listPrograms)

	huma.Register(api, huma.Operation{
		OperationID: "calculate-offers",
		Method:      http.MethodPost,
		Path:        "/api/calculate",
		Summary:     "Calculate mortgage offers",
		Description: "Calculates an offer for every program.\n\n" +
			"Invalid input is rejected with **422** in one error format, in two stages:\n" +
			"1. **Structure** (Huma, JSON Schema): required fields, types, string patterns, " +
			"`termYears` range, `propertyType` values, unknown fields.\n" +
			"2. **Business rules** (Go domain code): `price > 0`, `downPayment < price`.\n\n" +
			"An unavailable program is **not** an error: its offer has `available: false`, " +
			"no `payment` and a list of `reasons`.",
		Tags:   []string{"Calculator"},
		Errors: []int{http.StatusUnprocessableEntity},
	}, h.calculate)

	huma.Register(api, huma.Operation{
		OperationID: "update-program",
		Method:      http.MethodPatch,
		Path:        "/api/programs/{id}",
		Summary:     "Update program terms",
		Description: "Changes the interest rate and/or the minimum down payment. " +
			"Fields that are not sent stay unchanged. New terms apply to subsequent calculations.",
		Tags:   []string{"Programs"},
		Errors: []int{http.StatusNotFound},
	}, h.updateProgram)

	// Huma's ErrorModel.status is a Go int, documented as int64, which TypeScript
	// generators turn into BigInt. HTTP status codes fit int32 (a plain number).
	api.OpenAPI().Components.Schemas.Map()["ErrorModel"].Properties["status"].Format = "int32"

	return router, api
}

type handlers struct {
	programs *store.Programs
}

type programListOutput struct{ Body ProgramList }

func (h *handlers) listPrograms(_ context.Context, _ *struct{}) (*programListOutput, error) {
	programs := h.programs.List()
	out := &programListOutput{Body: ProgramList{Programs: make([]Program, len(programs))}}
	for i, p := range programs {
		out.Body.Programs[i] = toProgram(p)
	}
	return out, nil
}

type calculateInput struct{ Body CalculateRequest }

type calculateOutput struct{ Body CalculateResponse }

func (h *handlers) calculate(ctx context.Context, in *calculateInput) (*calculateOutput, error) {
	offers, err := mortgage.Calculate(in.Body.toDomain(), h.programs.List())
	if err != nil {
		return nil, problem(ctx, err)
	}
	out := &calculateOutput{Body: CalculateResponse{Offers: make([]Offer, len(offers))}}
	for i, o := range offers {
		out.Body.Offers[i] = toOffer(o)
	}
	return out, nil
}

type updateProgramInput struct {
	ID   string `path:"id" maxLength:"64" doc:"Program ID." example:"bank-a"`
	Body UpdateProgramRequest
}

type programOutput struct{ Body Program }

func (h *handlers) updateProgram(ctx context.Context, in *updateProgramInput) (*programOutput, error) {
	p, err := h.programs.UpdateTerms(in.ID, in.Body.toDomain())
	if err != nil {
		return nil, problem(ctx, err)
	}
	return &programOutput{Body: toProgram(p)}, nil
}

// problem turns domain and storage errors into RFC 9457 responses. Business
// rule violations use the same shape as Huma's own validation errors, so a
// client handles both the same way.
func problem(ctx context.Context, err error) error {
	var verr mortgage.ValidationError
	switch {
	case errors.As(err, &verr):
		details := make([]error, len(verr))
		for i, fe := range verr {
			location := "body"
			if fe.Field != "" {
				location += "." + fe.Field
			}
			details[i] = &huma.ErrorDetail{Location: location, Message: fe.Message, Value: fe.Value}
		}
		return huma.Error422UnprocessableEntity("validation failed", details...)
	case errors.Is(err, store.ErrNotFound):
		return huma.Error404NotFound(err.Error())
	default:
		// Huma would put err.Error() into the response; keep internals private.
		slog.ErrorContext(ctx, "request failed", "error", err)
		return huma.Error500InternalServerError("internal error")
	}
}
