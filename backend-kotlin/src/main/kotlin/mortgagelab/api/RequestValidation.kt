package mortgagelab.api

import jakarta.validation.Validator
import mortgagelab.domain.Coded
import org.springframework.core.MethodParameter
import org.springframework.http.HttpInputMessage
import org.springframework.http.HttpStatus
import org.springframework.http.converter.HttpMessageConverter
import org.springframework.web.bind.annotation.ControllerAdvice
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter
import tools.jackson.core.JacksonException
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.lang.reflect.Type
import kotlin.reflect.KClass
import kotlin.reflect.KParameter
import kotlin.reflect.full.primaryConstructor

/**
 * Jackson stops at the first problem in a JSON body (and Spring Boot configures it
 * leniently: "20" becomes 20, unknown properties are dropped), while Bean Validation
 * sees only bound objects. To report every problem at once, as Huma (Go), Zod (NestJS)
 * and the .NET backend do, a JSON body is checked against its Kotlin request type
 * before binding: unknown and missing properties, JSON types, then the Bean
 * Validation constraints of each property and of the whole object.
 */
@ControllerAdvice
class RequestValidation(private val mapper: JsonMapper, private val validator: Validator) : RequestBodyAdviceAdapter() {
    override fun supports(parameter: MethodParameter, targetType: Type, converterType: Class<out HttpMessageConverter<*>>) =
        targetType is Class<*> && targetType.kotlin in CONTRACT_CLASSES

    override fun beforeBodyRead(
        inputMessage: HttpInputMessage,
        parameter: MethodParameter,
        targetType: Type,
        converterType: Class<out HttpMessageConverter<*>>,
    ): HttpInputMessage {
        val bytes = inputMessage.body.readAllBytes()
        val body =
            try {
                mapper.readTree(bytes)
            } catch (e: JacksonException) {
                throw ProblemException(HttpStatus.BAD_REQUEST, "malformed JSON: ${e.originalMessage}")
            }
        val errors = validate(body, (targetType as Class<*>).kotlin)
        if (errors.isNotEmpty()) throw ProblemException.validation(errors)

        return object : HttpInputMessage by inputMessage { // binding reads the body again
            override fun getBody() = bytes.inputStream()
        }
    }

    fun validate(body: JsonNode, type: KClass<*>): List<ErrorDetail> {
        if (!body.isObject) return listOf(ErrorDetail("body", "expected object"))
        val parameters = type.primaryConstructor!!.parameters
        val names = parameters.map { it.name }.toSet()

        val errors = body.propertyNames().filter { it !in names }.map { ErrorDetail("body.$it", "unexpected property") }.toMutableList()
        for (parameter in parameters) {
            val name = parameter.name!!
            val location = "body.$name"
            val json = body.get(name)
            if (json == null) {
                if (!parameter.isOptional && !parameter.type.isMarkedNullable) errors += ErrorDetail(location, "required property is missing")
                continue
            }
            val value = read(json, parameter)
            if (value == null) {
                errors += ErrorDetail(location, expected(parameter))
                continue
            }
            if (validator.getConstraintsForClass(type.java).getConstraintsForProperty(name) != null) {
                validator.validateValue(type.java, name, value).forEach { errors += ErrorDetail(location, it.message, json.plainValue()) }
            }
        }

        if (errors.isEmpty()) { // rules on the whole object, e.g. "at least one property"
            validator.validate(mapper.treeToValue(body, type.java)).forEach { errors += ErrorDetail("body", it.message) }
        }
        return errors
    }

    /** The property value if the JSON has the right type, else null. Wire types yield their decimal. */
    private fun read(json: JsonNode, parameter: KParameter): Any? {
        val type = parameter.type.classifier as KClass<*>
        return when {
            json.isNull -> null
            type in WIRE_FORMATS -> if (json.isString) WIRE_FORMATS.getValue(type).parse(json.stringValue()) else null
            type == Int::class -> if (json.isInt) json.intValue() else null
            type == Boolean::class -> if (json.isBoolean) json.booleanValue() else null
            type.java.isEnum -> type.java.enumConstants.firstOrNull { json.isString && (it as Coded).code == json.stringValue() }
            else -> mapper.treeToValue(json, type.java)
        }
    }

    private fun expected(parameter: KParameter): String {
        val type = parameter.type.classifier as KClass<*>
        return when {
            type in WIRE_FORMATS -> "expected a decimal string matching ${WIRE_FORMATS.getValue(type).pattern}"
            type == Int::class -> "expected integer"
            type == Boolean::class -> "expected boolean"
            type.java.isEnum -> "expected one of: " + type.java.enumConstants.joinToString { (it as Coded).code }
            else -> "invalid value"
        }
    }

    private fun JsonNode.plainValue(): Any? = if (isNumber) numberValue() else stringValue()
}
