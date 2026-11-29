package mortgagelab.domain;

import java.math.BigDecimal;
import java.util.List;

/** The programs the service starts with, and the calculation of offers. */
public final class Mortgage {
  public static final int MIN_TERM_YEARS = 5;
  public static final int MAX_TERM_YEARS = 30;

  /** The fictional programs the service starts with. */
  public static final List<BankProgram> DEFAULT_PROGRAMS =
      List.of(
          new BankProgram(
              "bank-a",
              "Bank A",
              BigDecimal.valueOf(6),
              BigDecimal.valueOf(20),
              List.of(PropertyType.NEW_BUILDING),
              true),
          new BankProgram(
              "bank-b", "Bank B", BigDecimal.valueOf(12), BigDecimal.valueOf(30), List.of(), false),
          new BankProgram(
              "bank-c",
              "Bank C",
              BigDecimal.valueOf(14),
              BigDecimal.valueOf(15),
              List.of(),
              false));

  private Mortgage() {}

  /**
   * Validates the application and builds an offer for every program. An unavailable program is not
   * an error: it is an {@link Offer.Unavailable} with reasons.
   */
  public static Validated<List<Offer>> calculate(
      Application application, List<BankProgram> programs) {
    return Rules.validate(application, Rules.APPLICATION_CHECKS)
        .map(valid -> programs.stream().map(program -> offerFor(program, valid)).toList());
  }

  private static Offer offerFor(BankProgram program, Application application) {
    var loanAmount = application.price().subtract(application.downPayment());
    var reasons = Rules.checkEligibility(program, application);
    if (!reasons.isEmpty()) {
      return new Offer.Unavailable(program, loanAmount, reasons);
    }
    var payment = Annuity.payment(loanAmount, program.annualRate(), application.termYears() * 12);
    return new Offer.Available(program, loanAmount, payment);
  }
}
