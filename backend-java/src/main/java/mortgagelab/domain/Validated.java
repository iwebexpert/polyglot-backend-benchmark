package mortgagelab.domain;

import java.util.List;
import java.util.function.Function;

/** A value or every rule it violates: invalid input is data, not an exception. */
public sealed interface Validated<T> {
  record Valid<T>(T value) implements Validated<T> {}

  record Invalid<T>(List<FieldError> errors) implements Validated<T> {}

  default <R> Validated<R> map(Function<? super T, ? extends R> transform) {
    return switch (this) {
      case Valid<T>(var value) -> new Valid<>(transform.apply(value));
      case Invalid<T>(var errors) -> new Invalid<>(errors);
    };
  }
}
