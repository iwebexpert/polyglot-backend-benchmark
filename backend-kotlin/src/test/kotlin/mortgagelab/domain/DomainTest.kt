package mortgagelab.domain

import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.Arguments
import org.junit.jupiter.params.provider.CsvSource
import org.junit.jupiter.params.provider.MethodSource
import org.junit.jupiter.params.provider.ValueSource
import java.math.BigDecimal
import kotlin.test.assertEquals

private fun dec(text: String) = BigDecimal(text)

val VALID = Application(dec("10000000"), dec("2000000"), 20, PropertyType.NEW_BUILDING, familyProgram = true)

/** Fields reported as invalid, in order; empty when valid. */
fun <T> Validated<T>.invalidFields(): List<String> =
    when (this) {
        is Validated.Valid -> emptyList()
        is Validated.Invalid -> errors.map { it.field }
    }

class AnnuityTest {
    // Expected values come from an independent implementation (Python decimal,
    // 60 significant digits, ROUND_HALF_UP), not from this code.
    @ParameterizedTest(name = "{0}")
    @CsvSource(
        "textbook 100k at 6% for 30y,             100000,  6,    360, 599.55,   215838.00,   115838.00",
        "8M at 6% for 20y,                        8000000, 6,    240, 57314.48, 13755475.20, 5755475.20",
        "'8M at 14% for 20y, non-terminating',    8000000, 14,   240, 99481.66, 23875598.40, 15875598.40",
        "7M at 12% for 30y,                       7000000, 12,   360, 72002.88, 25921036.80, 18921036.80",
        "rounds up from .xx5066,                  4250000, 14,   60,  98890.07, 5933404.20,  1683404.20",
        "tiny rate,                               1000000, 0.01, 12,  83337.85, 1000054.20,  54.20",
        "zero rate,                               1200000, 0,    120, 10000.00, 1200000.00,  0.00",
        // 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding would give 1.66).
        "exact tie rounds away from zero,         99.90,   0,    60,  1.67,     100.20,      0.30",
    )
    fun `calculates reference payments`(name: String, principal: String, rate: String, months: Int, monthly: String, total: String, overpayment: String) {
        val payment = annuityPayment(dec(principal), dec(rate), months)
        assertEquals(listOf(monthly, total, overpayment), listOf(payment.monthly, payment.total, payment.overpayment).map { it.toPlainString() })
    }

    @ParameterizedTest
    @ValueSource(ints = [0, -1, MAX_TERM_YEARS * 12 + 1])
    fun `rejects invalid months`(months: Int) {
        assertThrows<IllegalArgumentException> { annuityPayment(dec("100000"), dec("6"), months) }
    }
}

class ApplicationChecksTest {
    @ParameterizedTest(name = "{0}")
    @MethodSource("cases")
    fun `validates applications`(name: String, application: Application, expected: List<String>) {
        assertEquals(expected, calculate(application, emptyList()).invalidFields())
    }

    companion object {
        @JvmStatic
        fun cases() =
            listOf(
                Arguments.of("valid", VALID, emptyList<String>()),
                Arguments.of("zero down payment", VALID.copy(downPayment = dec("0")), emptyList<String>()),
                Arguments.of("down payment one cent below price", VALID.copy(downPayment = dec("9999999.99")), emptyList<String>()),
                Arguments.of("term at lower bound", VALID.copy(termYears = MIN_TERM_YEARS), emptyList<String>()),
                Arguments.of("term at upper bound", VALID.copy(termYears = MAX_TERM_YEARS), emptyList<String>()),
                Arguments.of("term below lower bound", VALID.copy(termYears = MIN_TERM_YEARS - 1), listOf("termYears")),
                Arguments.of("term above upper bound", VALID.copy(termYears = MAX_TERM_YEARS + 1), listOf("termYears")),
                Arguments.of("negative down payment", VALID.copy(downPayment = dec("-0.01")), listOf("downPayment")),
                Arguments.of("down payment equal to price", VALID.copy(downPayment = VALID.price), listOf("downPayment")),
                // Price 0 also makes the down payment not less than the price: both are reported.
                Arguments.of("zero price", VALID.copy(price = dec("0")), listOf("price", "downPayment")),
                Arguments.of(
                    "every violation is reported",
                    VALID.copy(price = dec("-1"), downPayment = dec("-2"), termYears = 0),
                    listOf("price", "downPayment", "termYears"),
                ),
            )
    }
}

class EligibilityRulesTest {
    private val program = BankProgram("p", "P", dec("6"), dec("20"), listOf(PropertyType.NEW_BUILDING), familyProgramOnly = true)

    @ParameterizedTest(name = "{0}")
    @MethodSource("cases")
    fun `checks one condition`(name: String, rule: Rule, change: (BankProgram, Application) -> Pair<BankProgram, Application>, expected: ReasonCode?) {
        val (p, a) = change(program, VALID)
        assertEquals(expected, rule(p, a)?.code)
    }

    @Test
    fun `reports every reason`() {
        val application = VALID.copy(downPayment = dec("1000000"), propertyType = PropertyType.SECONDARY, familyProgram = false)
        assertEquals(
            listOf(ReasonCode.DOWN_PAYMENT_TOO_LOW, ReasonCode.PROPERTY_TYPE_NOT_ALLOWED, ReasonCode.FAMILY_PROGRAM_REQUIRED),
            checkEligibility(DEFAULT_PROGRAMS[0], application).map { it.code },
        )
    }

    @Test
    fun `explains the required down payment`() {
        assertEquals(
            "down payment must be at least 30% of the price (3000000.00)",
            minDownPayment(program.copy(minDownPaymentPercent = dec("30")), VALID.copy(downPayment = dec("1000000")))?.message,
        )
    }

    companion object {
        private fun case(name: String, rule: Rule, expected: ReasonCode?, change: (BankProgram, Application) -> Pair<BankProgram, Application>) =
            Arguments.of(name, rule, change, expected)

        @JvmStatic
        fun cases() =
            listOf(
                case("down payment exactly at minimum", ::minDownPayment, null) { p, a -> p to a },
                case("down payment one cent below minimum", ::minDownPayment, ReasonCode.DOWN_PAYMENT_TOO_LOW) { p, a ->
                    p to a.copy(downPayment = dec("1999999.99"))
                },
                case("fractional minimum, just enough", ::minDownPayment, null) { p, a ->
                    p.copy(minDownPaymentPercent = dec("15.5")) to a.copy(price = dec("1234567.89"), downPayment = dec("191358.03"))
                },
                case("fractional minimum, one cent short", ::minDownPayment, ReasonCode.DOWN_PAYMENT_TOO_LOW) { p, a ->
                    p.copy(minDownPaymentPercent = dec("15.5")) to a.copy(price = dec("1234567.89"), downPayment = dec("191358.02"))
                },
                case("allowed property type", ::allowedPropertyType, null) { p, a -> p to a },
                case("disallowed property type", ::allowedPropertyType, ReasonCode.PROPERTY_TYPE_NOT_ALLOWED) { p, a ->
                    p to a.copy(propertyType = PropertyType.SECONDARY)
                },
                case("empty list allows any type", ::allowedPropertyType, null) { p, a ->
                    p.copy(propertyTypes = emptyList()) to a.copy(propertyType = PropertyType.SECONDARY)
                },
                case("family program met", ::familyProgramOnly, null) { p, a -> p to a },
                case("family program not met", ::familyProgramOnly, ReasonCode.FAMILY_PROGRAM_REQUIRED) { p, a ->
                    p to a.copy(familyProgram = false)
                },
                case("family program not required", ::familyProgramOnly, null) { p, a ->
                    p.copy(familyProgramOnly = false) to a.copy(familyProgram = false)
                },
            )
    }
}

class MortgageTest {
    @Test
    fun `builds an offer per program`() {
        // 10M price, 2M (20%) down, new building, family program, 20 years.
        val offers = (calculate(VALID, DEFAULT_PROGRAMS) as Validated.Valid).value
        val summary =
            offers.map { offer ->
                when (offer) {
                    is Offer.Available -> "${offer.program.id} ${offer.loanAmount} ${offer.payment.monthly}"
                    is Offer.Unavailable -> "${offer.program.id} ${offer.loanAmount} ${offer.reasons.map { it.code }}"
                }
            }
        assertEquals(
            listOf("bank-a 8000000 57314.48", "bank-b 8000000 [DOWN_PAYMENT_TOO_LOW]", "bank-c 8000000 99481.66"), // bank-b needs 30%
            summary,
        )
    }

    @Test
    fun `rejects an invalid application`() {
        assertEquals(listOf("downPayment"), calculate(VALID.copy(downPayment = dec("10000000")), DEFAULT_PROGRAMS).invalidFields())
    }

    @Test
    fun `applies valid terms without touching the original`() {
        val original = DEFAULT_PROGRAMS[0]
        val updated = (original.withTerms(TermsUpdate(annualRate = dec("5.5"))) as Validated.Valid).value
        assertEquals(listOf("5.5", "20", "6"), listOf(updated.annualRate, updated.minDownPaymentPercent, original.annualRate).map { it.toPlainString() })
    }

    @Test
    fun `rejects invalid terms`() {
        val result = DEFAULT_PROGRAMS[0].withTerms(TermsUpdate(annualRate = dec("0"), minDownPaymentPercent = dec("100")))
        assertEquals(listOf("annualRate", "minDownPaymentPercent"), result.invalidFields())
    }
}
