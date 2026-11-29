package mortgagelab.api

import com.fasterxml.jackson.annotation.JsonCreator
import com.fasterxml.jackson.annotation.JsonIgnore
import com.fasterxml.jackson.annotation.JsonValue
import io.swagger.v3.oas.annotations.media.Schema
import jakarta.validation.constraints.AssertTrue
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import mortgagelab.domain.Application
import mortgagelab.domain.BankProgram
import mortgagelab.domain.Coded
import mortgagelab.domain.MAX_TERM_YEARS
import mortgagelab.domain.MIN_TERM_YEARS
import mortgagelab.domain.MONEY_SCALE
import mortgagelab.domain.Offer
import mortgagelab.domain.PropertyType
import mortgagelab.domain.Reason
import mortgagelab.domain.TermsUpdate
import mortgagelab.domain.plain
import org.springframework.boot.jackson.JacksonMixin
import java.math.BigDecimal
import kotlin.reflect.KClass

// The API contract: the Kotlin types the OpenAPI document is built from.

// ---------------------------------------------------------------------------
// Wire types. Decimals travel as JSON strings: JavaScript parses JSON numbers
// into binary floats, which cannot hold amounts like 0.1 exactly. Value classes
// keep Money and Percent apart at no runtime cost.
// ---------------------------------------------------------------------------

/** How a decimal travels as a JSON string: one definition for validation and OpenAPI. */
class WireFormat(val name: String, val pattern: String, val description: String, val example: String) {
    private val regex = Regex(pattern) // Java regex: \d is [0-9], as in Go and JavaScript

    fun parse(text: String): BigDecimal? = if (regex.matches(text)) BigDecimal(text) else null

    fun parseOrThrow(text: String): BigDecimal =
        requireNotNull(parse(text)) { "expected a decimal string matching $pattern" }
}

@JvmInline
value class MoneyInput(val value: BigDecimal) {
    @JsonValue fun json(): String = value.plain()

    companion object {
        val FORMAT = WireFormat(
            "MoneyInput",
            """^\d{1,12}(\.\d{1,2})?$""",
            "Non-negative amount in US dollars: a decimal string with up to 12 integer and 2 fractional digits.",
            "500000.00",
        )

        @JvmStatic @JsonCreator
        fun fromJson(text: String) = MoneyInput(FORMAT.parseOrThrow(text))
    }
}

@JvmInline
value class Money(val value: BigDecimal) {
    @JsonValue fun json(): String = value.setScale(MONEY_SCALE).toPlainString()

    companion object {
        val FORMAT = WireFormat(
            "Money",
            """^-?\d+\.\d{2}$""",
            "Amount in US dollars: a decimal string with exactly 2 fractional digits.",
            "2398.20",
        )

        @JvmStatic @JsonCreator
        fun fromJson(text: String) = Money(FORMAT.parseOrThrow(text))
    }
}

@JvmInline
value class Percent(val value: BigDecimal) {
    @JsonValue fun json(): String = value.setScale(2).toPlainString()

    companion object {
        val FORMAT = WireFormat(
            "Percent",
            """^\d{1,2}(\.\d{1,2})?$""",
            "Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.",
            "6.00",
        )

        @JvmStatic @JsonCreator
        fun fromJson(text: String) = Percent(FORMAT.parseOrThrow(text))
    }
}

val WIRE_FORMATS: Map<KClass<*>, WireFormat> =
    mapOf(MoneyInput::class to MoneyInput.FORMAT, Money::class to Money.FORMAT, Percent::class to Percent.FORMAT)

/** Enums travel as their codes ("new_building"); the domain stays free of Jackson annotations. */
@JacksonMixin(Coded::class)
interface CodedMixin {
    @get:JsonValue val code: String
}

// ---------------------------------------------------------------------------
// Programs.
// ---------------------------------------------------------------------------

@Schema(name = "Program")
data class ProgramDto(
    @Schema(example = "bank-a") val id: String,
    @Schema(example = "Bank A") val name: String,
    @Schema(description = "Annual interest rate, %.") val annualRate: Percent,
    @Schema(description = "Minimum down payment, % of the property price.", example = "20.00") val minDownPaymentPercent: Percent,
    @Schema(description = "Allowed property types; empty means any.") val propertyTypes: List<PropertyType>,
    @Schema(description = "Only for borrowers who meet the family program conditions.") val familyProgramOnly: Boolean,
)

data class ProgramList(val programs: List<ProgramDto>)

data class UpdateProgramRequest(
    @Schema(description = "New annual interest rate, %. Must be greater than 0.", example = "5.50") val annualRate: Percent? = null,
    @Schema(description = "New minimum down payment, % of the property price.", example = "15.00") val minDownPaymentPercent: Percent? = null,
) {
    @get:JsonIgnore
    @get:Schema(hidden = true)
    @get:AssertTrue(message = "expected at least one property")
    val hasChanges: Boolean get() = annualRate != null || minDownPaymentPercent != null
}

// ---------------------------------------------------------------------------
// Calculation.
// ---------------------------------------------------------------------------

data class CalculateRequest(
    @Schema(description = "Property price. Must be greater than 0.", example = "500000") val price: MoneyInput,
    @Schema(description = "Down payment. Must be less than the price.", example = "100000") val downPayment: MoneyInput,
    @Schema(description = "Loan term in years.", example = "30")
    @Min(MIN_TERM_YEARS.toLong(), message = TERM_MESSAGE)
    @Max(MAX_TERM_YEARS.toLong(), message = TERM_MESSAGE)
    val termYears: Int,
    @Schema(example = "new_building") val propertyType: PropertyType,
    @Schema(description = "The borrower meets the family mortgage program conditions.", example = "true") val familyProgram: Boolean,
)

private const val TERM_MESSAGE = "expected number between $MIN_TERM_YEARS and $MAX_TERM_YEARS"

data class CalculateResponse(
    @Schema(description = "One offer per program, in program order.") val offers: List<OfferDto>,
)

@Schema(name = "Offer")
data class OfferDto(
    @Schema(example = "bank-a") val programId: String,
    @Schema(example = "Bank A") val programName: String,
    val available: Boolean,
    @Schema(description = "Annual interest rate, %.") val annualRate: Percent,
    @Schema(description = "Price minus down payment.", example = "400000.00") val loanAmount: Money,
    @Schema(description = "Present only when the program is available.") val payment: PaymentDto? = null,
    @Schema(description = "Why the program is unavailable; empty when available.") val reasons: List<Reason>,
)

@Schema(name = "Payment")
data class PaymentDto(
    @Schema(description = "Monthly annuity payment.") val monthly: Money,
    @Schema(description = "Sum of all payments.", example = "863352.00") val total: Money,
    @Schema(description = "Total minus loan amount.", example = "463352.00") val overpayment: Money,
)

/** Contract classes whose value-class properties the OpenAPI customizer rewrites. */
val CONTRACT_CLASSES: List<KClass<*>> =
    listOf(ProgramDto::class, UpdateProgramRequest::class, CalculateRequest::class, OfferDto::class, PaymentDto::class)

// ---------------------------------------------------------------------------
// Mapping between the contract and the domain.
// ---------------------------------------------------------------------------

fun CalculateRequest.toDomain() = Application(price.value, downPayment.value, termYears, propertyType, familyProgram)

fun UpdateProgramRequest.toDomain() = TermsUpdate(annualRate?.value, minDownPaymentPercent?.value)

fun BankProgram.toDto() =
    ProgramDto(id, name, Percent(annualRate), Percent(minDownPaymentPercent), propertyTypes, familyProgramOnly)

fun Offer.toDto(): OfferDto =
    when (this) {
        is Offer.Available ->
            OfferDto(
                program.id, program.name, available = true, Percent(program.annualRate), Money(loanAmount),
                payment = PaymentDto(Money(payment.monthly), Money(payment.total), Money(payment.overpayment)),
                reasons = emptyList(),
            )
        is Offer.Unavailable ->
            OfferDto(program.id, program.name, available = false, Percent(program.annualRate), Money(loanAmount), reasons = reasons)
    }
