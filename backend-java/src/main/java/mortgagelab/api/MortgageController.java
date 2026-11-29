package mortgagelab.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Size;
import mortgagelab.api.Contract.CalculateRequest;
import mortgagelab.api.Contract.CalculateResponse;
import mortgagelab.api.Contract.OfferDto;
import mortgagelab.api.Contract.ProgramDto;
import mortgagelab.api.Contract.ProgramList;
import mortgagelab.api.Contract.UpdateProgramRequest;
import mortgagelab.api.Problem.ErrorModel;
import mortgagelab.api.Problem.ProblemException;
import mortgagelab.domain.Mortgage;
import mortgagelab.domain.Validated;
import mortgagelab.store.ProgramStore;
import mortgagelab.store.UpdateResult;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The three endpoints of the API. */
@RestController
@RequestMapping("/api")
public class MortgageController {
  private static final String PROBLEM = "application/problem+json";
  private static final int PROGRAM_ID_MAX_LENGTH = 64;

  private final ProgramStore store;

  public MortgageController(ProgramStore store) {
    this.store = store;
  }

  @Tag(name = "Programs")
  @Operation(
      operationId = "list-programs",
      summary = "List bank programs",
      description =
          "Returns all bank programs with their current terms and eligibility conditions.")
  @GetMapping("/programs")
  public ProgramList listPrograms() {
    return new ProgramList(store.list().stream().map(ProgramDto::from).toList());
  }

  @Tag(name = "Calculator")
  @Operation(
      operationId = "calculate-offers",
      summary = "Calculate mortgage offers",
      description =
          """
          Calculates an offer for every program.

          Invalid input is rejected with **422** in one error format, in two stages:
          1. **Structure** (the Java request type): required fields, JSON types, string patterns, \
          `termYears` range, `propertyType` values, unknown fields.
          2. **Business rules** (domain code): `price > 0`, `downPayment < price`.

          An unavailable program is **not** an error: its offer has `available: false`, no \
          `payment` and a list of `reasons`.\
          """)
  @ApiResponse(responseCode = "200", description = "OK")
  @ApiResponse(
      responseCode = "422",
      description = "Invalid input",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ErrorModel.class)))
  @PostMapping("/calculate")
  public CalculateResponse calculateOffers(@RequestBody CalculateRequest request) {
    return switch (Mortgage.calculate(request.toDomain(), store.list())) {
      case Validated.Valid(var offers) ->
          new CalculateResponse(offers.stream().map(OfferDto::from).toList());
      case Validated.Invalid(var errors) ->
          throw ProblemException.validation(Problem.toDetails(errors));
    };
  }

  @Tag(name = "Programs")
  @Operation(
      operationId = "update-program",
      summary = "Update program terms",
      description =
          "Changes the interest rate and/or the minimum down payment. Fields that are not sent"
              + " stay unchanged. New terms apply to subsequent calculations.")
  @ApiResponse(responseCode = "200", description = "OK")
  @ApiResponse(
      responseCode = "404",
      description = "Program not found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ErrorModel.class)))
  @ApiResponse(
      responseCode = "422",
      description = "Invalid input",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ErrorModel.class)))
  @PatchMapping("/programs/{id}")
  public ProgramDto updateProgram(
      @Parameter(description = "Program ID.", example = "bank-a")
          @PathVariable
          @Size(
              max = PROGRAM_ID_MAX_LENGTH,
              message = "expected length <= " + PROGRAM_ID_MAX_LENGTH)
          String id,
      @RequestBody UpdateProgramRequest request) {
    return switch (store.updateTerms(id, request.toDomain())) {
      case UpdateResult.Updated(var program) -> ProgramDto.from(program);
      case UpdateResult.Invalid(var errors) ->
          throw ProblemException.validation(Problem.toDetails(errors));
      case UpdateResult.NotFound() ->
          throw new ProblemException(HttpStatus.NOT_FOUND, "program not found");
    };
  }
}
