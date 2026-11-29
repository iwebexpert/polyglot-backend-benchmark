package mortgagelab.api;

import java.util.List;
import java.util.Objects;
import mortgagelab.api.Problem.ErrorDetail;
import mortgagelab.api.Problem.ErrorModel;
import mortgagelab.api.Problem.ProblemException;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/** Writes every error as an RFC 9457 problem: {@code {status, title, detail, errors}}. */
@RestControllerAdvice
public class ProblemHandler {
  private static final Logger log = LoggerFactory.getLogger(ProblemHandler.class);

  @ExceptionHandler
  public ResponseEntity<ErrorModel> handle(Exception exception) {
    return switch (exception) {
      case ProblemException e -> respond(e.status(), e.getMessage(), e.errors());
      // Constraints on handler parameters, e.g. @Size on a path variable, checked by Spring MVC.
      case HandlerMethodValidationException e ->
          respond(HttpStatus.UNPROCESSABLE_CONTENT, "validation failed", pathErrors(e));
      case NoResourceFoundException _ -> respond(HttpStatus.NOT_FOUND, "no such endpoint", null);
      // The body is checked before binding (RequestValidation), so this means "no body at all".
      case HttpMessageNotReadableException _ ->
          respond(
              HttpStatus.BAD_REQUEST,
              "malformed JSON",
              List.of(new ErrorDetail("body", "expected a JSON body")));
      // Other Spring MVC errors (405, 415, ...) carry their status and an RFC 9457 body.
      case ErrorResponse e -> {
        var detail = e.getBody().getDetail();
        yield respond(e.getStatusCode(), detail != null ? detail : exception.getMessage(), null);
      }
      default -> {
        // Unknown errors are logged, never sent to the client.
        log.error("Request failed", exception);
        yield respond(HttpStatus.INTERNAL_SERVER_ERROR, "internal error", null);
      }
    };
  }

  private static List<ErrorDetail> pathErrors(HandlerMethodValidationException exception) {
    return exception.getParameterValidationResults().stream()
        .flatMap(result ->
            result.getResolvableErrors().stream()
                .map(error ->
                    new ErrorDetail(
                        "path." + result.getMethodParameter().getParameterName(),
                        Objects.requireNonNullElse(error.getDefaultMessage(), "invalid value"),
                        result.getArgument())))
        .toList();
  }

  private static ResponseEntity<ErrorModel> respond(
      HttpStatusCode status, @Nullable String detail, @Nullable List<ErrorDetail> errors) {
    var title =
        switch (status.value()) {
          // Spring 7 uses the RFC 9110 phrase "Unprocessable Content"; the contract (Huma) uses the
          // older one.
          case 422 -> "Unprocessable Entity";
          default -> {
            var known = HttpStatus.resolve(status.value());
            yield known == null ? status.toString() : known.getReasonPhrase();
          }
        };
    return ResponseEntity.status(status)
        .contentType(MediaType.APPLICATION_PROBLEM_JSON)
        .body(
            new ErrorModel(status.value(), title, Objects.requireNonNullElse(detail, ""), errors));
  }
}
