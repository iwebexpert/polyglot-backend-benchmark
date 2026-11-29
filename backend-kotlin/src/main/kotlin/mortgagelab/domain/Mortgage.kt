package mortgagelab.domain

const val MIN_TERM_YEARS = 5
const val MAX_TERM_YEARS = 30

/** The fictional programs the service starts with. */
val DEFAULT_PROGRAMS: List<BankProgram> =
    listOf(
        BankProgram(
            id = "bank-a",
            name = "Bank A",
            annualRate = 6.toBigDecimal(),
            minDownPaymentPercent = 20.toBigDecimal(),
            propertyTypes = listOf(PropertyType.NEW_BUILDING),
            familyProgramOnly = true,
        ),
        BankProgram("bank-b", "Bank B", 12.toBigDecimal(), 30.toBigDecimal(), propertyTypes = emptyList(), familyProgramOnly = false),
        BankProgram("bank-c", "Bank C", 14.toBigDecimal(), 15.toBigDecimal(), propertyTypes = emptyList(), familyProgramOnly = false),
    )

/**
 * Validates the application and builds an offer for every program. An unavailable
 * program is not an error: it is an [Offer.Unavailable] with reasons.
 */
fun calculate(application: Application, programs: List<BankProgram>): Validated<List<Offer>> =
    validate(application, applicationChecks).map { valid -> programs.map { offerFor(it, valid) } }

private fun offerFor(program: BankProgram, application: Application): Offer {
    val loanAmount = application.price - application.downPayment
    val reasons = checkEligibility(program, application)
    return if (reasons.isEmpty()) {
        Offer.Available(program, loanAmount, annuityPayment(loanAmount, program.annualRate, application.termYears * 12))
    } else {
        Offer.Unavailable(program, loanAmount, reasons)
    }
}

/** A copy of the program with new terms, or every rule the new terms violate. */
fun BankProgram.withTerms(update: TermsUpdate): Validated<BankProgram> =
    validate(
        copy(
            annualRate = update.annualRate ?: annualRate,
            minDownPaymentPercent = update.minDownPaymentPercent ?: minDownPaymentPercent,
        ),
        programChecks,
    )
