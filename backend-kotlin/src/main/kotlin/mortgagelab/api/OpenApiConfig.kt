package mortgagelab.api

import io.swagger.v3.core.jackson.ModelResolver
import io.swagger.v3.oas.annotations.Hidden
import io.swagger.v3.oas.models.info.Info
import io.swagger.v3.oas.models.media.Schema
import io.swagger.v3.oas.models.servers.Server
import mortgagelab.domain.Coded
import mortgagelab.domain.PropertyType
import mortgagelab.domain.ReasonCode
import org.springdoc.core.customizers.OpenApiCustomizer
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.http.MediaType
import org.springframework.stereotype.Controller
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.ResponseBody
import kotlin.reflect.KClass
import kotlin.reflect.full.findAnnotation
import kotlin.reflect.full.memberProperties
import kotlin.reflect.jvm.javaField

/** Adjusts the OpenAPI document that springdoc builds from the Kotlin types. */
@Configuration(proxyBeanMethods = false)
class OpenApiConfig {
    init {
        ModelResolver.enumsAsRef = true // enums become named components: PropertyType, ReasonCode
    }

    @Bean
    fun mortgageOpenApi() =
        OpenApiCustomizer { api ->
            api.info = Info()
                .title("Mortgage Lab API (Kotlin)")
                .version("0.1.0")
                .description("Experimental mortgage calculator. All bank programs are fictional.")
            val schemas = api.components.schemas

            // Wire types and enums: one definition each, from the Kotlin code.
            WIRE_FORMATS.values.forEach { f -> schemas[f.name] = stringSchema().pattern(f.pattern).description(f.description).examples(listOf(f.example)) }
            schemas["PropertyType"] = codes(PropertyType.entries, "`new_building` — primary market, `secondary` — resale.")
            schemas["ReasonCode"] = codes(ReasonCode.entries, "Machine-readable reason why a program is unavailable.")

            // Value classes are erased to BigDecimal on the JVM, so springdoc sees numbers:
            // point those properties at their wire type instead.
            for (type in CONTRACT_CLASSES) {
                val properties = schemas[schemaName(type)]?.properties ?: continue
                for (property in type.memberProperties) {
                    val format = WIRE_FORMATS[property.returnType.classifier] ?: continue
                    val generated = properties[property.name] ?: continue
                    // The example as written in @Schema: swagger parsed it as a number ("20.00" → 20.0).
                    val example = property.javaField?.getAnnotation(io.swagger.v3.oas.annotations.media.Schema::class.java)?.example
                    properties[property.name] = Schema<Any>()
                        .`$ref`(format.name)
                        .description(generated.description)
                        .examples(example?.ifEmpty { null }?.let { listOf(it) })
                }
            }
            // The API never sends or accepts null: a nullable Kotlin property means "optional".
            for (properties in schemas.values.mapNotNull { it.properties }) {
                for ((name, property) in properties) {
                    property.types?.remove("null")
                    val nonNull = property.oneOf?.filterNot { it.types == setOf("null") }
                    if (nonNull?.size == 1) properties[name] = nonNull.single().description(property.description)
                }
            }
            // Relative URLs, as in the other backends. springdoc fills an empty list with the
            // request's host, so the OpenAPI default for "no servers" is written out explicitly.
            api.servers = listOf(Server().url("/"))
            // Bean Validation's @AssertTrue is code; this documents the same rule.
            schemas["UpdateProgramRequest"]?.minProperties = 1
        }

    private fun stringSchema() = Schema<Any>().types(mutableSetOf("string"))

    private fun codes(values: List<Coded>, description: String) =
        stringSchema().description(description).also { schema -> schema.enum = values.map { it.code } }

    private fun schemaName(type: KClass<*>) =
        type.findAnnotation<io.swagger.v3.oas.annotations.media.Schema>()?.name?.ifEmpty { null } ?: type.simpleName
}

/** Scalar, loaded from a pinned CDN version, as in the other backends; no AI agent or telemetry. */
@Hidden
@Controller
class DocsController {
    @GetMapping("/docs", produces = [MediaType.TEXT_HTML_VALUE])
    @ResponseBody
    fun docs() = DOCS_PAGE

    @GetMapping("/openapi.yaml")
    fun yaml() = "forward:/openapi.json.yaml" // springdoc serves YAML at <api-docs path>.yaml
}

private val DOCS_PAGE = """
<!doctype html>
<html>
  <head>
    <title>Mortgage Lab API (Kotlin)</title>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body>
    <div id="app"></div>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.85.0"></script>
    <script>
      Scalar.createApiReference('#app', {
        url: '/openapi.json',
        agent: { disabled: true },
        telemetry: false,
        showDeveloperTools: 'never',
      })
    </script>
  </body>
</html>
""".trimIndent()
