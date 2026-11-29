package mortgagelab.domain;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.params.provider.Arguments.arguments;

import java.math.BigDecimal;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

class DomainTest {
  private static BigDecimal dec(String text) {
    return new BigDecimal(text);
  }

  /** An application for a new building, from a family program participant. */
  private static Application application(String price, String downPayment, int termYears) {
    return application(price, downPayment, termYears, PropertyType.NEW_BUILDING, true);
  }

  private static Application application(
      String price, String downPayment, int termYears, PropertyType type, boolean family) {
    return new Application(dec(price), dec(downPayment), termYears, type, family);
  }

  private static final Application VALID = application("10000000", "2000000", 20);

  /** Fields reported as invalid, in order; empty when valid. */
  private static <T> List<String> invalidFields(Validated<T> result) {
    return switch (result) {
      case Validated.Valid<T> _ -> List.of();
      case Validated.Invalid<T>(var errors) -> errors.stream().map(FieldError::field).toList();
    };
  }

  /** The value of a valid result; fails the test otherwise. */
  private static <T> T valid(Validated<T> result) {
    return switch (result) {
      case Validated.Valid<T>(var value) -> value;
      case Validated.Invalid<T>(var errors) -> throw new AssertionError("invalid: " + errors);
    };
  }

  @Nested
  class AnnuityTest {
    // Expected values come from an independent implementation (Python decimal,
    // 60 significant digits, ROUND_HALF_UP), not from this code.
    @ParameterizedTest(name = "{0}")
    @CsvSource({
      "textbook 100k at 6% for 30y,             100000,  6,    360, 599.55,   215838.00,   115838.00",
      "8M at 6% for 20y,                        8000000, 6,    240, 57314.48, 13755475.20, 5755475.20",
      "'8M at 14% for 20y, non-terminating',    8000000, 14,   240, 99481.66, 23875598.40, 15875598.40",
      "7M at 12% for 30y,                       7000000, 12,   360, 72002.88, 25921036.80, 18921036.80",
      "rounds up from .xx5066,                  4250000, 14,   60,  98890.07, 5933404.20,  1683404.20",
      "tiny rate,                               1000000, 0.01, 12,  83337.85, 1000054.20,  54.20",
      "zero rate,                               1200000, 0,    120, 10000.00, 1200000.00,  0.00",
      // 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding: 1.66).
      "exact tie rounds away from zero,         99.90,   0,    60,  1.67,     100.20,      0.30",
    })
    void calculatesReferencePayments(
        String name,
        String principal,
        String rate,
        int months,
        String monthly,
        String total,
        String overpayment) {
      var payment = Annuity.payment(dec(principal), dec(rate), months);
      assertEquals(
          List.of(monthly, total, overpayment),
          Stream.of(payment.monthly(), payment.total(), payment.overpayment())
              .map(BigDecimal::toPlainString)
              .toList());
    }

    @ParameterizedTest
    @ValueSource(ints = {0, -1, Mortgage.MAX_TERM_YEARS * 12 + 1})
    void rejectsInvalidMonths(int months) {
      assertThrows(
          IllegalArgumentException.class, () -> Annuity.payment(dec("100000"), dec("6"), months));
    }
  }

  @Nested
  class ApplicationChecksTest {
    @ParameterizedTest(name = "{0}")
    @MethodSource("mortgagelab.domain.DomainTest#applicationCases")
    void validatesApplications(String name, Application application, List<String> expected) {
      assertEquals(expected, invalidFields(Mortgage.calculate(application, List.of())));
    }
  }

  static Stream<Arguments> applicationCases() {
    return Stream.of(
        arguments("valid", VALID, List.of()),
        arguments("zero down payment", application("10000000", "0", 20), List.of()),
        arguments(
            "down payment one cent below price",
            application("10000000", "9999999.99", 20),
            List.of()),
        arguments(
            "term at lower bound",
            application("10000000", "2000000", Mortgage.MIN_TERM_YEARS),
            List.of()),
        arguments(
            "term at upper bound",
            application("10000000", "2000000", Mortgage.MAX_TERM_YEARS),
            List.of()),
        arguments(
            "term below lower bound",
            application("10000000", "2000000", Mortgage.MIN_TERM_YEARS - 1),
            List.of("termYears")),
        arguments(
            "term above upper bound",
            application("10000000", "2000000", Mortgage.MAX_TERM_YEARS + 1),
            List.of("termYears")),
        arguments(
            "negative down payment", application("10000000", "-0.01", 20), List.of("downPayment")),
        arguments(
            "down payment equal to price",
            application("10000000", "10000000", 20),
            List.of("downPayment")),
        // Price 0 also makes the down payment not less than the price: both are reported.
        arguments("zero price", application("0", "2000000", 20), List.of("price", "downPayment")),
        arguments(
            "every violation is reported",
            application("-1", "-2", 0),
            List.of("price", "downPayment", "termYears")));
  }

  @Nested
  class EligibilityRulesTest {
    @ParameterizedTest(name = "{0}")
    @MethodSource("mortgagelab.domain.DomainTest#eligibilityCases")
    void checksOneCondition(
        String name,
        Rules.Rule rule,
        BankProgram program,
        Application application,
        ReasonCode expected) {
      assertEquals(expected, rule.check(program, application).map(Reason::code).orElse(null));
    }

    @Test
    void reportsEveryReason() {
      var application = application("10000000", "1000000", 20, PropertyType.SECONDARY, false);
      assertEquals(
          List.of(
              ReasonCode.DOWN_PAYMENT_TOO_LOW,
              ReasonCode.PROPERTY_TYPE_NOT_ALLOWED,
              ReasonCode.FAMILY_PROGRAM_REQUIRED),
          Rules.checkEligibility(Mortgage.DEFAULT_PROGRAMS.getFirst(), application).stream()
              .map(Reason::code)
              .toList());
    }

    @Test
    void explainsTheRequiredDownPayment() {
      var reason =
          Rules.minDownPayment(
              program("30", List.of(PropertyType.NEW_BUILDING), true),
              application("10000000", "1000000", 20));
      assertEquals(
          "down payment must be at least 30% of the price (3000000.00)",
          reason.orElseThrow().message());
    }
  }

  /** A program at 6% for new buildings, for family program participants only. */
  private static BankProgram program(
      String minDownPaymentPercent, List<PropertyType> types, boolean familyOnly) {
    return new BankProgram("p", "P", dec("6"), dec(minDownPaymentPercent), types, familyOnly);
  }

  static Stream<Arguments> eligibilityCases() {
    var program = program("20", List.of(PropertyType.NEW_BUILDING), true);
    var fractional = program("15.5", List.of(PropertyType.NEW_BUILDING), true);
    Rules.Rule minDownPayment = Rules::minDownPayment;
    Rules.Rule allowedPropertyType = Rules::allowedPropertyType;
    Rules.Rule familyProgramOnly = Rules::familyProgramOnly;
    return Stream.of(
        arguments("down payment exactly at minimum", minDownPayment, program, VALID, null),
        arguments(
            "down payment one cent below minimum",
            minDownPayment,
            program,
            application("10000000", "1999999.99", 20),
            ReasonCode.DOWN_PAYMENT_TOO_LOW),
        arguments(
            "fractional minimum, just enough",
            minDownPayment,
            fractional,
            application("1234567.89", "191358.03", 20),
            null),
        arguments(
            "fractional minimum, one cent short",
            minDownPayment,
            fractional,
            application("1234567.89", "191358.02", 20),
            ReasonCode.DOWN_PAYMENT_TOO_LOW),
        arguments("allowed property type", allowedPropertyType, program, VALID, null),
        arguments(
            "disallowed property type",
            allowedPropertyType,
            program,
            application("10000000", "2000000", 20, PropertyType.SECONDARY, true),
            ReasonCode.PROPERTY_TYPE_NOT_ALLOWED),
        arguments(
            "empty list allows any type",
            allowedPropertyType,
            program("20", List.of(), true),
            application("10000000", "2000000", 20, PropertyType.SECONDARY, true),
            null),
        arguments("family program met", familyProgramOnly, program, VALID, null),
        arguments(
            "family program not met",
            familyProgramOnly,
            program,
            application("10000000", "2000000", 20, PropertyType.NEW_BUILDING, false),
            ReasonCode.FAMILY_PROGRAM_REQUIRED),
        arguments(
            "family program not required",
            familyProgramOnly,
            program("20", List.of(PropertyType.NEW_BUILDING), false),
            application("10000000", "2000000", 20, PropertyType.NEW_BUILDING, false),
            null));
  }

  @Nested
  class MortgageTest {
    @Test
    void buildsAnOfferPerProgram() {
      // 10M price, 2M (20%) down, new building, family program, 20 years: bank-b needs 30%.
      var offers = valid(Mortgage.calculate(VALID, Mortgage.DEFAULT_PROGRAMS));
      var summary =
          offers.stream()
              .map(offer ->
                  switch (offer) {
                    case Offer.Available a ->
                        a.program().id() + " " + a.loanAmount() + " " + a.payment().monthly();
                    case Offer.Unavailable u ->
                        u.program().id()
                            + " "
                            + u.loanAmount()
                            + " "
                            + u.reasons().stream().map(Reason::code).toList();
                  })
              .toList();
      assertEquals(
          List.of(
              "bank-a 8000000 57314.48",
              "bank-b 8000000 [DOWN_PAYMENT_TOO_LOW]",
              "bank-c 8000000 99481.66"),
          summary);
    }

    @Test
    void rejectsAnInvalidApplication() {
      assertEquals(
          List.of("downPayment"),
          invalidFields(
              Mortgage.calculate(
                  application("10000000", "10000000", 20), Mortgage.DEFAULT_PROGRAMS)));
    }

    @Test
    void appliesValidTermsWithoutTouchingTheOriginal() {
      var original = Mortgage.DEFAULT_PROGRAMS.getFirst();
      var program = valid(original.withTerms(new TermsUpdate(dec("5.5"), null)));
      assertEquals(
          List.of("5.5", "20", "6"),
          Stream.of(program.annualRate(), program.minDownPaymentPercent(), original.annualRate())
              .map(BigDecimal::toPlainString)
              .toList());
    }

    @Test
    void rejectsInvalidTerms() {
      var result =
          Mortgage.DEFAULT_PROGRAMS.getFirst().withTerms(new TermsUpdate(dec("0"), dec("100")));
      assertEquals(List.of("annualRate", "minDownPaymentPercent"), invalidFields(result));
    }
  }
}
