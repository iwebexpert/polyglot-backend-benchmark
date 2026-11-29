package mortgagelab.domain;

import java.math.BigDecimal;
import java.util.List;
import java.util.Objects;

/**
 * A bank mortgage program. Percent values are plain numbers: 6 means 6%.
 *
 * @param propertyTypes allowed property types; empty means any
 */
public record BankProgram(
    String id,
    String name,
    BigDecimal annualRate,
    BigDecimal minDownPaymentPercent,
    List<PropertyType> propertyTypes,
    boolean familyProgramOnly) {

  public BankProgram {
    propertyTypes = List.copyOf(propertyTypes); // immutable, so readers can share programs
  }

  /** A copy of the program with new terms, or every rule the new terms violate. */
  public Validated<BankProgram> withTerms(TermsUpdate update) {
    var updated =
        new BankProgram(
            id,
            name,
            Objects.requireNonNullElse(update.annualRate(), annualRate),
            Objects.requireNonNullElse(update.minDownPaymentPercent(), minDownPaymentPercent),
            propertyTypes,
            familyProgramOnly);
    return Rules.validate(updated, Rules.PROGRAM_CHECKS);
  }
}
