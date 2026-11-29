package mortgagelab.api

import mortgagelab.domain.Coded
import mortgagelab.domain.FieldError
import mortgagelab.domain.plain
import org.slf4j.LoggerFactory
import org.springframework.http.HttpStatus
import org.springframework.http.HttpStatusCode
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.http.converter.HttpMessageNotReadableException
import org.springframework.web.ErrorResponse
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice
import org.springframework.web.method.annotation.HandlerMethodValidationException
import java.math.BigDecimal

// Errors: RFC 9457 problem details in the same shape as the Go (Huma) API.

data class ErrorDetail(
    @field:io.swagger.v3.oas.annotations.media.Schema(description = "Where the error occurred, e.g. 'body.price' or 'path.id'.")
    val location: String,
    val message: String,
    val value: Any? = null,
)

data class ErrorModel(val status: Int, val title: String, val detail: String, val errors: List<ErrorDetail>? = null)

/** An error response; thrown by handlers and the request validator, written by [ProblemHandler]. */
class ProblemException(val status: HttpStatusCode, val detail: String, val errors: List<ErrorDetail>? = null) :
    RuntimeException(detail) {
    companion object {
        fun validation(errors: List<ErrorDetail>) = ProblemException(HttpStatus.UNPROCESSABLE_CONTENT, "validation failed", errors)
    }
}

/** Domain field names become request locations: "downPayment" → "body.downPayment". */
fun List<FieldError>.toDetails(): List<ErrorDetail> =
    map { error ->
        val value =
            when (val v = error.value) {
                is BigDecimal -> v.plain()
                is Coded -> v.code
                else -> v
            }
        ErrorDetail(if (error.field.isEmpty()) "body" else "body.${error.field}", error.message, value)
    }

@RestControllerAdvice
class ProblemHandler {
    private val log = LoggerFactory.getLogger(javaClass)

    @ExceptionHandler
    fun handle(exception: Exception): ResponseEntity<ErrorModel> =
        when (exception) {
            is ProblemException -> respond(exception.status, exception.detail, exception.errors)
            // Constraints on handler parameters, e.g. @Size on a path variable, checked by Spring MVC.
            is HandlerMethodValidationException -> respond(HttpStatus.UNPROCESSABLE_CONTENT, "validation failed", exception.pathErrors())
            // The body is checked before binding (RequestValidation), so this means "no body at all".
            is HttpMessageNotReadableException -> respond(HttpStatus.BAD_REQUEST, "malformed JSON: the request has no body")
            is ErrorResponse -> respond(exception.statusCode, exception.body.detail ?: exception.message.orEmpty())
            else -> {
                // Unknown errors are logged, never sent to the client.
                log.error("Request failed", exception)
                respond(HttpStatus.INTERNAL_SERVER_ERROR, "internal error")
            }
        }

    private fun HandlerMethodValidationException.pathErrors() =
        parameterValidationResults.flatMap { result ->
            result.resolvableErrors.map { ErrorDetail("path.${result.methodParameter.parameterName}", it.defaultMessage ?: "invalid value", result.argument) }
        }

    private fun respond(status: HttpStatusCode, detail: String, errors: List<ErrorDetail>? = null): ResponseEntity<ErrorModel> {
        val title =
            when (status.value()) {
                // Spring 7 uses the RFC 9110 phrase "Unprocessable Content"; the contract (Huma) uses the older one.
                422 -> "Unprocessable Entity"
                else -> HttpStatus.resolve(status.value())?.reasonPhrase ?: status.toString()
            }
        return ResponseEntity.status(status)
            .contentType(MediaType.APPLICATION_PROBLEM_JSON)
            .body(ErrorModel(status.value(), title, detail, errors))
    }
}
