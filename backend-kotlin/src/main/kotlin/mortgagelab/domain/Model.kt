package mortgagelab.domain

import java.math.BigDecimal

/** A value with a stable wire name: Kotlin names follow Kotlin style, codes are the contract. */
interface Coded {
    val code: String
}

enum class PropertyType(override val code: String) : Coded {
    NEW_BUILDING("new_building"),
    SECONDARY("secondary"),
}

/** Why a program is unavailable. Clients branch on codes; messages are for people. */
enum class ReasonCode(override val code: String) : Coded {
    DOWN_PAYMENT_TOO_LOW("down_payment_too_low"),
    PROPERTY_TYPE_NOT_ALLOWED("property_type_not_allowed"),
    FAMILY_PROGRAM_REQUIRED("family_program_required"),
}

/** What a borrower submits to get offers. */
data class Application(
    val price: BigDecimal,
    val downPayment: BigDecimal,
    val termYears: Int,
    val propertyType: PropertyType, // a closed enum: an unknown value cannot get this far
    val familyProgram: Boolean, // the borrower meets the family mortgage program conditions
)

/** A bank mortgage program. Percent values are plain numbers: 6 means 6%. */
data class BankProgram(
    val id: String,
    val name: String,
    val annualRate: BigDecimal,
    val minDownPaymentPercent: BigDecimal,
    val propertyTypes: List<PropertyType>, // allowed property types; empty means any
    val familyProgramOnly: Boolean,
)

/** Program terms to change; null fields stay as they are. */
data class TermsUpdate(
    val annualRate: BigDecimal? = null,
    val minDownPaymentPercent: BigDecimal? = null,
)

data class Payment(
    val monthly: BigDecimal, // fixed monthly payment
    val total: BigDecimal, // monthly × number of months
    val overpayment: BigDecimal, // total − principal
)

data class Reason(val code: ReasonCode, val message: String)

/** The outcome of matching an application against one program: a payment exists only for available programs. */
sealed interface Offer {
    val program: BankProgram
    val loanAmount: BigDecimal

    data class Available(override val program: BankProgram, override val loanAmount: BigDecimal, val payment: Payment) : Offer

    data class Unavailable(override val program: BankProgram, override val loanAmount: BigDecimal, val reasons: List<Reason>) : Offer
}

/** One invalid input field. [field] is the name API clients see; empty means the whole input. */
data class FieldError(val field: String, val message: String, val value: Any? = null)

/** A value or every rule it violates: invalid input is data, not an exception. */
sealed interface Validated<out T> {
    data class Valid<out T>(val value: T) : Validated<T>

    data class Invalid(val errors: List<FieldError>) : Validated<Nothing>
}

inline fun <T, R> Validated<T>.map(transform: (T) -> R): Validated<R> =
    when (this) {
        is Validated.Valid -> Validated.Valid(transform(value))
        is Validated.Invalid -> this
    }
