package mortgagelab.domain;

import java.math.BigDecimal;

/**
 * What a borrower submits to get offers.
 *
 * @param propertyType a closed enum: an unknown value cannot get this far
 * @param familyProgram the borrower meets the family mortgage program conditions
 */
public record Application(
    BigDecimal price,
    BigDecimal downPayment,
    int termYears,
    PropertyType propertyType,
    boolean familyProgram) {}
