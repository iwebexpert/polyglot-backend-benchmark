package mortgagelab.api;

import io.swagger.v3.core.jackson.ModelResolver;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.servers.Server;
import java.lang.reflect.RecordComponent;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import mortgagelab.domain.Coded;
import mortgagelab.domain.PropertyType;
import mortgagelab.domain.ReasonCode;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Adjusts the OpenAPI document that springdoc builds from the Java types. */
@Configuration(proxyBeanMethods = false)
public class OpenApiConfig {
  static {
    ModelResolver.enumsAsRef = true; // enums become named components: PropertyType, ReasonCode
  }

  @Bean
  OpenApiCustomizer mortgageOpenApi() {
    return api -> {
      api.setInfo(
          new Info()
              .title("Mortgage Lab API (Java)")
              .version("0.1.0")
              .description("Experimental mortgage calculator. All bank programs are fictional."));
      var schemas = api.getComponents().getSchemas();

      // Wire types and enums: one definition each, from the Java code.
      for (var format : Contract.WIRE_FORMATS.values()) {
        var wire = stringSchema(format.description());
        wire.setPattern(format.pattern().pattern());
        wire.setExamples(List.of(format.example()));
        schemas.put(format.name(), wire);
      }
      schemas.put(
          "PropertyType",
          codes(PropertyType.values(), "`new_building` — primary market, `secondary` — resale."));
      schemas.put(
          "ReasonCode",
          codes(ReasonCode.values(), "Machine-readable reason why a program is unavailable."));

      for (var type : Contract.SCHEMAS) {
        Schema<?> schema = schemas.get(schemaName(type));
        if (schema == null || schema.getProperties() == null) {
          continue;
        }
        var properties = schema.getProperties();
        for (var component : type.getRecordComponents()) {
          // Records with a @JsonValue reach swagger as objects: point those properties at their
          // wire type instead, with the description and example written in @Schema.
          var format = Contract.WIRE_FORMATS.get(component.getType());
          var generated = properties.get(component.getName());
          if (format == null || generated == null) {
            continue;
          }
          var annotation =
              component
                  .getAccessor()
                  .getAnnotation(io.swagger.v3.oas.annotations.media.Schema.class);
          var example = annotation == null ? "" : annotation.example();
          var reference = new Schema<Object>();
          reference.set$ref(format.name());
          reference.setDescription(generated.getDescription());
          if (!example.isEmpty()) {
            reference.setExamples(List.of(example));
          }
          properties.put(component.getName(), reference);
        }
        // The API never sends or accepts null: a @Nullable component means "optional".
        schema.setRequired(
            Arrays.stream(type.getRecordComponents())
                .filter(component -> !Contract.isOptional(component))
                .map(RecordComponent::getName)
                .sorted()
                .toList());
      }
      // Relative URLs, as in the other backends. springdoc fills an empty list with the
      // request's host, so the OpenAPI default for "no servers" is written out explicitly.
      api.setServers(List.of(new Server().url("/")));
      // Bean Validation's @AssertTrue is code; this documents the same rule.
      schemas.get("UpdateProgramRequest").setMinProperties(1);
    };
  }

  private static Schema<Object> stringSchema(String description) {
    var schema = new Schema<Object>();
    schema.setTypes(new LinkedHashSet<>(List.of("string")));
    schema.setDescription(description);
    return schema;
  }

  private static Schema<Object> codes(Coded[] values, String description) {
    var schema = stringSchema(description);
    schema.setEnum(Arrays.stream(values).<Object>map(Coded::code).toList());
    return schema;
  }

  private static String schemaName(Class<?> type) {
    var annotation = type.getAnnotation(io.swagger.v3.oas.annotations.media.Schema.class);
    return annotation == null || annotation.name().isEmpty()
        ? type.getSimpleName()
        : annotation.name();
  }
}
