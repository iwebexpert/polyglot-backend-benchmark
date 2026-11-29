package mortgagelab.domain;

import java.math.BigDecimal;

/**
 * A fixed monthly annuity payment.
 *
 * @param total monthly × number of months
 * @param overpayment total − principal
 */
public record Payment(BigDecimal monthly, BigDecimal total, BigDecimal overpayment) {}
