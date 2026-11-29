package mortgagelab.domain;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Optional;
import java.util.stream.Collectors;

/**
 * Input validation and eligibility rules: plain functions in lists. {@code BigDecimal} is always
 * compared with {@code compareTo} or {@code signum}: {@code equals} would also compare the scale
 * (2.0 is not equal to 2.00).
 */
public final class Rules {
  private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

  private Rules() {}

  // ---------------------------------------------------------------------------
  // Input validation: the input itself is wrong, the request must be rejected.
  // ---------------------------------------------------------------------------

  /** One validation rule. Returns an error when the value violates it. */
  @FunctionalInterface
  public interface Check<T> {
    Optional<FieldError> check(T value);
  }

  /** Runs all checks and reports every violation at once. */
  public static <T> Validated<T> validate(T value, List<Check<T>> checks) {
    var errors = checks.stream().flatMap(check -> check.check(value).stream()).toList();
    return errors.isEmpty() ? new Validated.Valid<>(value) : new Validated.Invalid<>(errors);
  }

  public static Optional<FieldError> pricePositive(Application a) {
    return a.price().signum() > 0
        ? Optional.empty()
        : Optional.of(new FieldError("price", "must be greater than 0", a.price()));
  }

  public static Optional<FieldError> downPaymentNotNegative(Application a) {
    return a.downPayment().signum() < 0
        ? Optional.of(new FieldError("downPayment", "must not be negative", a.downPayment()))
        : Optional.empty();
  }

  public static Optional<FieldError> downPaymentBelowPrice(Application a) {
    return a.downPayment().compareTo(a.price()) < 0
        ? Optional.empty()
        : Optional.of(
            new FieldError("downPayment", "must be less than the property price", a.downPayment()));
  }

  public static Optional<FieldError> termWithinLimits(Application a) {
    return a.termYears() >= Mortgage.MIN_TERM_YEARS && a.termYears() <= Mortgage.MAX_TERM_YEARS
        ? Optional.empty()
        : Optional.of(
            new FieldError(
                "termYears",
                "must be within "
                    + Mortgage.MIN_TERM_YEARS
                    + ".."
                    + Mortgage.MAX_TERM_YEARS
                    + " years",
                a.termYears()));
  }

  public static final List<Check<Application>> APPLICATION_CHECKS =
      List.of(
          Rules::pricePositive,
          Rules::downPaymentNotNegative,
          Rules::downPaymentBelowPrice,
          Rules::termWithinLimits);

  public static Optional<FieldError> annualRateInRange(BankProgram p) {
    return p.annualRate().signum() > 0 && p.annualRate().compareTo(HUNDRED) < 0
        ? Optional.empty()
        : Optional.of(
            new FieldError(
                "annualRate", "must be greater than 0 and less than 100", p.annualRate()));
  }

  public static Optional<FieldError> minDownPaymentInRange(BankProgram p) {
    return p.minDownPaymentPercent().signum() >= 0
            && p.minDownPaymentPercent().compareTo(HUNDRED) < 0
        ? Optional.empty()
        : Optional.of(
            new FieldError(
                "minDownPaymentPercent",
                "must be at least 0 and less than 100",
                p.minDownPaymentPercent()));
  }

  public static final List<Check<BankProgram>> PROGRAM_CHECKS =
      List.of(Rules::annualRateInRange, Rules::minDownPaymentInRange);

  // ---------------------------------------------------------------------------
  // Eligibility: the input is valid, but a particular program cannot be offered.
  // ---------------------------------------------------------------------------

  /** One eligibility condition. Returns a reason when the condition does not hold. */
  @FunctionalInterface
  public interface Rule {
    Optional<Reason> check(BankProgram program, Application application);
  }

  public static Optional<Reason> minDownPayment(BankProgram p, Application a) {
    // downPayment / price >= min / 100, rewritten without division to stay exact.
    var minimum = a.price().multiply(p.minDownPaymentPercent());
    if (a.downPayment().multiply(HUNDRED).compareTo(minimum) >= 0) {
      return Optional.empty();
    }
    var required = minimum.movePointLeft(2).setScale(Annuity.MONEY_SCALE, RoundingMode.CEILING);
    return Optional.of(
        new Reason(
            ReasonCode.DOWN_PAYMENT_TOO_LOW,
            "down payment must be at least "
                + plain(p.minDownPaymentPercent())
                + "% of the price ("
                + required.toPlainString()
                + ")"));
  }

  public static Optional<Reason> allowedPropertyType(BankProgram p, Application a) {
    if (p.propertyTypes().isEmpty() || p.propertyTypes().contains(a.propertyType())) {
      return Optional.empty();
    }
    var allowed = p.propertyTypes().stream().map(Coded::code).collect(Collectors.joining(", "));
    return Optional.of(
        new Reason(
            ReasonCode.PROPERTY_TYPE_NOT_ALLOWED, "property type must be one of: " + allowed));
  }

  public static Optional<Reason> familyProgramOnly(BankProgram p, Application a) {
    return !p.familyProgramOnly() || a.familyProgram()
        ? Optional.empty()
        : Optional.of(
            new Reason(
                ReasonCode.FAMILY_PROGRAM_REQUIRED,
                "available only to family program participants"));
  }

  public static final List<Rule> ELIGIBILITY_RULES =
      List.of(Rules::minDownPayment, Rules::allowedPropertyType, Rules::familyProgramOnly);

  /** Every reason the program is unavailable for a valid application; empty means available. */
  public static List<Reason> checkEligibility(BankProgram program, Application application) {
    return ELIGIBILITY_RULES.stream()
        .flatMap(rule -> rule.check(program, application).stream())
        .toList();
  }

  /** Shortest exact form: 20.00 → "20", 15.50 → "15.5". */
  public static String plain(BigDecimal value) {
    return value.stripTrailingZeros().toPlainString();
  }
}
