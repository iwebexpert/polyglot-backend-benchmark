package mortgagelab.domain;

/**
 * One invalid input field.
 *
 * @param field the name API clients see
 * @param value the rejected value: a {@link java.math.BigDecimal} or an {@link Integer}
 */
public record FieldError(String field, String message, Object value) {}
