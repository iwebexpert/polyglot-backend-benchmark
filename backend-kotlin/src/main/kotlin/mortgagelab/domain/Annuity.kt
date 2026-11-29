package mortgagelab.domain

import java.math.BigDecimal
import java.math.RoundingMode

// Rounding policy, kept in one place:
//  - money is rounded once, at the end, to MONEY_SCALE digits, half away from zero
//    (RoundingMode.HALF_UP in Java terms);
//  - non-terminating intermediate values (monthly rate, growth factor) keep 20 fractional digits;
//  - multiplication and pow are exact; every division names its scale and rounding mode.
//    No MathContext is needed, and Kotlin's `/` operator is never used on BigDecimal:
//    it keeps the scale of the dividend, so 6 / 1200 would be 0.
const val MONEY_SCALE = 2
private const val INTERMEDIATE_SCALE = 20
private val COMMERCIAL = RoundingMode.HALF_UP
private val MONTHLY_RATE_DIVISOR = BigDecimal(1200) // 12 months × 100%
private const val MAX_MONTHS = MAX_TERM_YEARS * 12

/**
 * Fixed monthly payment of an annuity loan:
 *
 *     A = P × r × (1+r)^n / ((1+r)^n − 1),  where r = annual rate / 12 / 100,
 *
 * and A = P / n for a zero rate. `total` is A × n: the last-payment adjustment of a
 * real repayment schedule is out of scope.
 */
fun annuityPayment(principal: BigDecimal, annualRatePercent: BigDecimal, months: Int): Payment {
    require(months in 1..MAX_MONTHS) { "months must be within 1..$MAX_MONTHS, got $months" }

    val n = months.toBigDecimal()
    val r = annualRatePercent.divide(MONTHLY_RATE_DIVISOR, INTERMEDIATE_SCALE, COMMERCIAL)
    val monthly =
        if (r.signum() == 0) {
            principal.divide(n, MONEY_SCALE, COMMERCIAL)
        } else {
            val growth = (BigDecimal.ONE + r).pow(months).setScale(INTERMEDIATE_SCALE, COMMERCIAL)
            (principal * r * growth).divide(growth - BigDecimal.ONE, MONEY_SCALE, COMMERCIAL)
        }

    val total = monthly * n
    return Payment(monthly, total, total - principal)
}
