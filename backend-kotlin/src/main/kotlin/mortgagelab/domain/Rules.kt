package mortgagelab.domain

import java.math.BigDecimal
import java.math.RoundingMode

private val HUNDRED = BigDecimal(100)

// ---------------------------------------------------------------------------
// Input validation: the input itself is wrong, the request must be rejected.
// BigDecimal is always compared with <, >, compareTo or signum: `==` would also
// compare the scale (2.0 != 2.00).
// ---------------------------------------------------------------------------

/** One validation rule. Returns null when the value passes. */
typealias Check<T> = (T) -> FieldError?

/** Runs all checks and reports every violation at once. */
fun <T> validate(value: T, checks: List<Check<T>>): Validated<T> {
    val errors = checks.mapNotNull { check -> check(value) }
    return if (errors.isEmpty()) Validated.Valid(value) else Validated.Invalid(errors)
}

fun pricePositive(a: Application) =
    if (a.price.signum() > 0) null else FieldError("price", "must be greater than 0", a.price)

fun downPaymentNotNegative(a: Application) =
    if (a.downPayment.signum() < 0) FieldError("downPayment", "must not be negative", a.downPayment) else null

fun downPaymentBelowPrice(a: Application) =
    if (a.downPayment < a.price) null else FieldError("downPayment", "must be less than the property price", a.downPayment)

fun termWithinLimits(a: Application) =
    if (a.termYears in MIN_TERM_YEARS..MAX_TERM_YEARS) {
        null
    } else {
        FieldError("termYears", "must be within $MIN_TERM_YEARS..$MAX_TERM_YEARS years", a.termYears)
    }

val applicationChecks: List<Check<Application>> =
    listOf(::pricePositive, ::downPaymentNotNegative, ::downPaymentBelowPrice, ::termWithinLimits)

fun annualRateInRange(p: BankProgram) =
    if (p.annualRate.signum() > 0 && p.annualRate < HUNDRED) {
        null
    } else {
        FieldError("annualRate", "must be greater than 0 and less than 100", p.annualRate)
    }

fun minDownPaymentInRange(p: BankProgram) =
    if (p.minDownPaymentPercent.signum() >= 0 && p.minDownPaymentPercent < HUNDRED) {
        null
    } else {
        FieldError("minDownPaymentPercent", "must be at least 0 and less than 100", p.minDownPaymentPercent)
    }

val programChecks: List<Check<BankProgram>> = listOf(::annualRateInRange, ::minDownPaymentInRange)

// ---------------------------------------------------------------------------
// Eligibility: the input is valid, but a particular program cannot be offered.
// ---------------------------------------------------------------------------

/** One eligibility condition. Returns null when the condition holds. */
typealias Rule = (BankProgram, Application) -> Reason?

fun minDownPayment(p: BankProgram, a: Application): Reason? {
    // downPayment / price >= min / 100, rewritten without division to stay exact.
    if (a.downPayment * HUNDRED >= a.price * p.minDownPaymentPercent) return null
    val required = (a.price * p.minDownPaymentPercent).movePointLeft(2).setScale(MONEY_SCALE, RoundingMode.CEILING)
    return Reason(
        ReasonCode.DOWN_PAYMENT_TOO_LOW,
        "down payment must be at least ${p.minDownPaymentPercent.plain()}% of the price (${required.toPlainString()})",
    )
}

fun allowedPropertyType(p: BankProgram, a: Application): Reason? =
    if (p.propertyTypes.isEmpty() || a.propertyType in p.propertyTypes) {
        null
    } else {
        Reason(ReasonCode.PROPERTY_TYPE_NOT_ALLOWED, "property type must be one of: " + p.propertyTypes.joinToString { it.code })
    }

fun familyProgramOnly(p: BankProgram, a: Application): Reason? =
    if (!p.familyProgramOnly || a.familyProgram) {
        null
    } else {
        Reason(ReasonCode.FAMILY_PROGRAM_REQUIRED, "available only to family program participants")
    }

val eligibilityRules: List<Rule> = listOf(::minDownPayment, ::allowedPropertyType, ::familyProgramOnly)

/** Every reason the program is unavailable for a valid application; empty means available. */
fun checkEligibility(program: BankProgram, application: Application): List<Reason> =
    eligibilityRules.mapNotNull { rule -> rule(program, application) }

/** Shortest exact form: 20.00 → "20", 15.50 → "15.5". */
fun BigDecimal.plain(): String = stripTrailingZeros().toPlainString()
