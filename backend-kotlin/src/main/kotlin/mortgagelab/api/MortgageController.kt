package mortgagelab.api

import io.swagger.v3.oas.annotations.Operation
import io.swagger.v3.oas.annotations.Parameter
import io.swagger.v3.oas.annotations.media.Content
import io.swagger.v3.oas.annotations.media.Schema
import io.swagger.v3.oas.annotations.responses.ApiResponse
import io.swagger.v3.oas.annotations.tags.Tag
import jakarta.validation.constraints.Size
import mortgagelab.domain.Validated
import mortgagelab.domain.calculate
import mortgagelab.store.ProgramStore
import mortgagelab.store.UpdateResult
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PatchMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

private const val PROBLEM = "application/problem+json"
private const val PROGRAM_ID_MAX_LENGTH = 64

@RestController
@RequestMapping("/api")
class MortgageController(private val store: ProgramStore) {
    @Tag(name = "Programs")
    @Operation(
        operationId = "list-programs",
        summary = "List bank programs",
        description = "Returns all bank programs with their current terms and eligibility conditions.",
    )
    @GetMapping("/programs")
    fun listPrograms() = ProgramList(store.list().map { it.toDto() })

    @Tag(name = "Calculator")
    @Operation(
        operationId = "calculate-offers",
        summary = "Calculate mortgage offers",
        description = """Calculates an offer for every program.

Invalid input is rejected with **422** in one error format, in two stages:
1. **Structure** (the Kotlin request type): required fields, JSON types, string patterns, `termYears` range, `propertyType` values, unknown fields.
2. **Business rules** (domain code): `price > 0`, `downPayment < price`.

An unavailable program is **not** an error: its offer has `available: false`, no `payment` and a list of `reasons`.""",
    )
    @ApiResponse(responseCode = "200", description = "OK")
    @ApiResponse(responseCode = "422", description = "Invalid input", content = [Content(mediaType = PROBLEM, schema = Schema(implementation = ErrorModel::class))])
    @PostMapping("/calculate")
    fun calculateOffers(@RequestBody request: CalculateRequest): CalculateResponse =
        when (val result = calculate(request.toDomain(), store.list())) {
            is Validated.Valid -> CalculateResponse(result.value.map { it.toDto() })
            is Validated.Invalid -> throw ProblemException.validation(result.errors.toDetails())
        }

    @Tag(name = "Programs")
    @Operation(
        operationId = "update-program",
        summary = "Update program terms",
        description = "Changes the interest rate and/or the minimum down payment. " +
            "Fields that are not sent stay unchanged. New terms apply to subsequent calculations.",
    )
    @ApiResponse(responseCode = "200", description = "OK")
    @ApiResponse(responseCode = "404", description = "Program not found", content = [Content(mediaType = PROBLEM, schema = Schema(implementation = ErrorModel::class))])
    @ApiResponse(responseCode = "422", description = "Invalid input", content = [Content(mediaType = PROBLEM, schema = Schema(implementation = ErrorModel::class))])
    @PatchMapping("/programs/{id}")
    fun updateProgram(
        @Parameter(description = "Program ID.", example = "bank-a")
        @PathVariable
        @Size(max = PROGRAM_ID_MAX_LENGTH, message = "expected length <= $PROGRAM_ID_MAX_LENGTH")
        id: String,
        @RequestBody request: UpdateProgramRequest,
    ): ProgramDto =
        when (val result = store.updateTerms(id, request.toDomain())) {
            is UpdateResult.Updated -> result.program.toDto()
            is UpdateResult.Invalid -> throw ProblemException.validation(result.errors.toDetails())
            UpdateResult.NotFound -> throw ProblemException(HttpStatus.NOT_FOUND, "program not found")
        }
}
