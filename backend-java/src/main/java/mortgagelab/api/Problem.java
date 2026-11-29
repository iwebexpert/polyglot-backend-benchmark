package mortgagelab.api;

import io.swagger.v3.oas.annotations.media.Schema;
import java.io.Serial;
import java.math.BigDecimal;
import java.util.List;
import mortgagelab.domain.Coded;
import mortgagelab.domain.FieldError;
import mortgagelab.domain.Rules;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;

/** Errors: RFC 9457 problem details in the same shape as the Go (Huma) API. */
public final class Problem {
  private Problem() {}

  public record ErrorDetail(
      @Schema(description = "Where the error occurred, e.g. 'body.price' or 'path.id'.")
          String location,
      String message,
      @Nullable Object value) {

    ErrorDetail(String location, String message) {
      this(location, message, null);
    }
  }

  public record ErrorModel(
      int status, String title, String detail, @Nullable List<ErrorDetail> errors) {}

  /**
   * An error response; thrown by handlers and the request validator, written by {@link
   * ProblemHandler}.
   */
  public static final class ProblemException extends RuntimeException {
    @Serial private static final long serialVersionUID = 1;

    private final transient HttpStatusCode status;
    private final transient @Nullable List<ErrorDetail> errors;

    ProblemException(HttpStatusCode status, String detail, @Nullable List<ErrorDetail> errors) {
      super(detail);
      this.status = status;
      this.errors = errors;
    }

    ProblemException(HttpStatusCode status, String detail) {
      this(status, detail, null);
    }

    static ProblemException validation(List<ErrorDetail> errors) {
      return new ProblemException(HttpStatus.UNPROCESSABLE_CONTENT, "validation failed", errors);
    }

    HttpStatusCode status() {
      return status;
    }

    @Nullable List<ErrorDetail> errors() {
      return errors;
    }
  }

  /** Domain field names become request locations: "downPayment" → "body.downPayment". */
  static List<ErrorDetail> toDetails(List<FieldError> errors) {
    return errors.stream()
        .map(error -> {
          Object value =
              switch (error.value()) {
                case BigDecimal decimal -> Rules.plain(decimal);
                case Coded coded -> coded.code();
                default -> error.value();
              };
          var location = error.field().isEmpty() ? "body" : "body." + error.field();
          return new ErrorDetail(location, error.message(), value);
        })
        .toList();
  }
}
