package mortgagelab.domain;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * Rounding policy, kept in one place:
 *
 * <ul>
 *   <li>money is rounded once, at the end, to {@link #MONEY_SCALE} digits, half away from zero
 *       ({@link RoundingMode#HALF_UP} in Java terms);
 *   <li>non-terminating intermediate values (monthly rate, growth factor) keep 20 fractional
 *       digits;
 *   <li>multiplication and {@code pow} are exact; every division names its scale and rounding mode.
 *       No {@code MathContext} is needed. The shorter overloads are never used: {@code
 *       divide(divisor)} throws for a non-terminating quotient such as 14 / 1200, and {@code
 *       divide(divisor, mode)} keeps the dividend's scale, so 6 / 1200 would be 0.
 * </ul>
 */
public final class Annuity {
  public static final int MONEY_SCALE = 2;
  private static final int INTERMEDIATE_SCALE = 20;
  private static final RoundingMode COMMERCIAL = RoundingMode.HALF_UP;
  private static final BigDecimal MONTHLY_RATE_DIVISOR = BigDecimal.valueOf(1200); // 12 × 100%
  private static final int MAX_MONTHS = Mortgage.MAX_TERM_YEARS * 12;

  private Annuity() {}

  /**
   * Fixed monthly payment of an annuity loan:
   *
   * <pre>A = P × r × (1+r)^n / ((1+r)^n − 1),  where r = annual rate / 12 / 100,</pre>
   *
   * and A = P / n for a zero rate. {@code total} is A × n: the last-payment adjustment of a real
   * repayment schedule is out of scope.
   */
  public static Payment payment(BigDecimal principal, BigDecimal annualRatePercent, int months) {
    if (months < 1 || months > MAX_MONTHS) {
      throw new IllegalArgumentException(
          "months must be within 1.." + MAX_MONTHS + ", got " + months);
    }
    var n = BigDecimal.valueOf(months);
    var r = annualRatePercent.divide(MONTHLY_RATE_DIVISOR, INTERMEDIATE_SCALE, COMMERCIAL);
    BigDecimal monthly;
    if (r.signum() == 0) {
      monthly = principal.divide(n, MONEY_SCALE, COMMERCIAL);
    } else {
      var growth = BigDecimal.ONE.add(r).pow(months).setScale(INTERMEDIATE_SCALE, COMMERCIAL);
      monthly =
          principal
              .multiply(r)
              .multiply(growth)
              .divide(growth.subtract(BigDecimal.ONE), MONEY_SCALE, COMMERCIAL);
    }
    var total = monthly.multiply(n);
    return new Payment(monthly, total, total.subtract(principal));
  }
}
