package mortgagelab.store;

import java.util.List;
import mortgagelab.domain.BankProgram;
import mortgagelab.domain.FieldError;

/** The outcome of a program update. */
public sealed interface UpdateResult {
  record Updated(BankProgram program) implements UpdateResult {}

  record Invalid(List<FieldError> errors) implements UpdateResult {}

  record NotFound() implements UpdateResult {}
}
