package mortgagelab.domain;

import java.math.BigDecimal;
import java.util.List;

/**
 * The outcome of matching an application against one program: a payment exists only for available
 * programs.
 */
public sealed interface Offer {
  BankProgram program();

  BigDecimal loanAmount();

  record Available(BankProgram program, BigDecimal loanAmount, Payment payment) implements Offer {}

  record Unavailable(BankProgram program, BigDecimal loanAmount, List<Reason> reasons)
      implements Offer {}
}
