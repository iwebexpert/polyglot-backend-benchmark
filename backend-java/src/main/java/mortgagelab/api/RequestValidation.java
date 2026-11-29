package mortgagelab.api;

import jakarta.validation.Validator;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import mortgagelab.api.Problem.ErrorDetail;
import mortgagelab.api.Problem.ProblemException;
import mortgagelab.domain.Coded;
import org.jspecify.annotations.Nullable;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Jackson stops at the first problem in a JSON body (and Spring Boot configures it leniently: "20"
 * becomes 20, unknown properties are dropped), while Bean Validation sees only bound objects. To
 * report every problem at once, as Huma (Go), Zod (NestJS) and the other backends do, a JSON body
 * is checked against its request record before binding: unknown and missing properties, JSON types,
 * then the Bean Validation constraints of each property and of the whole object.
 */
@ControllerAdvice
public class RequestValidation extends RequestBodyAdviceAdapter {
  private final JsonMapper mapper;
  private final Validator validator;

  public RequestValidation(JsonMapper mapper, Validator validator) {
    this.mapper = mapper;
    this.validator = validator;
  }

  @Override
  public boolean supports(
      MethodParameter parameter,
      Type targetType,
      Class<? extends HttpMessageConverter<?>> converterType) {
    return targetType instanceof Class<?> type && Contract.REQUESTS.contains(type);
  }

  @Override
  public HttpInputMessage beforeBodyRead(
      HttpInputMessage inputMessage,
      MethodParameter parameter,
      Type targetType,
      Class<? extends HttpMessageConverter<?>> converterType)
      throws IOException {
    var bytes = inputMessage.getBody().readAllBytes();
    JsonNode body;
    try {
      body = mapper.readTree(bytes);
    } catch (JacksonException e) {
      throw new ProblemException(
          HttpStatus.BAD_REQUEST,
          "malformed JSON",
          List.of(new ErrorDetail("body", e.getOriginalMessage())));
    }
    var errors = validate(body, (Class<?>) targetType);
    if (!errors.isEmpty()) {
      throw ProblemException.validation(errors);
    }
    return new HttpInputMessage() { // binding reads the body again
      @Override
      public InputStream getBody() {
        return new ByteArrayInputStream(bytes);
      }

      @Override
      public HttpHeaders getHeaders() {
        return inputMessage.getHeaders();
      }
    };
  }

  /** Every structural error of {@code body} against the record {@code type}; empty when valid. */
  List<ErrorDetail> validate(JsonNode body, Class<?> type) {
    if (!body.isObject()) {
      return List.of(new ErrorDetail("body", "expected object"));
    }
    var components = type.getRecordComponents();
    Set<String> names =
        Arrays.stream(components).map(RecordComponent::getName).collect(Collectors.toSet());

    var errors = new ArrayList<ErrorDetail>();
    for (var name : body.propertyNames()) {
      if (!names.contains(name)) {
        errors.add(new ErrorDetail("body." + name, "unexpected property"));
      }
    }
    var constraints = validator.getConstraintsForClass(type);
    for (var component : components) {
      var name = component.getName();
      var location = "body." + name;
      var json = body.get(name);
      if (json == null) {
        if (!Contract.isOptional(component)) {
          errors.add(new ErrorDetail(location, "required property is missing"));
        }
        continue;
      }
      var value = read(json, component.getType());
      if (value == null) {
        errors.add(new ErrorDetail(location, expected(component.getType())));
        continue;
      }
      if (constraints.getConstraintsForProperty(name) != null) {
        for (var violation : validator.validateValue(type, name, value)) {
          errors.add(new ErrorDetail(location, violation.getMessage(), plainValue(json)));
        }
      }
    }

    if (errors.isEmpty()) { // rules on the whole object, e.g. "at least one property"
      for (var violation : validator.validate(mapper.treeToValue(body, type))) {
        errors.add(new ErrorDetail("body", violation.getMessage()));
      }
    }
    return errors;
  }

  /**
   * The property value if the JSON has the right type, else null. Wire types yield their decimal.
   */
  private @Nullable Object read(JsonNode json, Class<?> type) {
    if (json.isNull()) {
      return null;
    }
    var format = Contract.WIRE_FORMATS.get(type);
    if (format != null) {
      return json.isString() ? format.parse(json.stringValue()).orElse(null) : null;
    }
    if (type == int.class) {
      return json.isInt() ? json.intValue() : null;
    }
    if (type == boolean.class) {
      return json.isBoolean() ? json.booleanValue() : null;
    }
    if (type.isEnum()) {
      return Arrays.stream(type.getEnumConstants())
          .filter(
              constant -> json.isString() && ((Coded) constant).code().equals(json.stringValue()))
          .findFirst()
          .orElse(null);
    }
    return mapper.treeToValue(json, type);
  }

  private static String expected(Class<?> type) {
    var format = Contract.WIRE_FORMATS.get(type);
    if (format != null) {
      return "expected a decimal string matching " + format.pattern();
    }
    if (type == int.class) {
      return "expected integer";
    }
    if (type == boolean.class) {
      return "expected boolean";
    }
    if (type.isEnum()) {
      return "expected one of: "
          + Arrays.stream(type.getEnumConstants())
              .map(constant -> ((Coded) constant).code())
              .collect(Collectors.joining(", "));
    }
    return "invalid value";
  }

  private static @Nullable Object plainValue(JsonNode json) {
    return json.isNumber() ? json.numberValue() : json.stringValue();
  }
}
