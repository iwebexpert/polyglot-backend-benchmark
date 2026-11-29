package mortgagelab.domain;

import java.math.BigDecimal;
import org.jspecify.annotations.Nullable;

/** Program terms to change; null fields stay as they are. */
public record TermsUpdate(
    @Nullable BigDecimal annualRate, @Nullable BigDecimal minDownPaymentPercent) {}
