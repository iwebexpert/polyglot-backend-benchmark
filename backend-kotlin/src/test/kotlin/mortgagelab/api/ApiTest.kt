package mortgagelab.api

import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.http.MediaType
import org.springframework.test.annotation.DirtiesContext
import org.springframework.test.json.JsonCompareMode
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.ResultActionsDsl
import org.springframework.test.web.servlet.get
import org.springframework.test.web.servlet.patch
import org.springframework.test.web.servlet.post
import tools.jackson.databind.json.JsonMapper
import tools.jackson.databind.node.ObjectNode
import java.io.File
import kotlin.test.assertEquals

private const val VALID_REQUEST =
    """{"price":"10000000","downPayment":"2000000","termYears":20,"propertyType":"new_building","familyProgram":true}"""

@SpringBootTest
@AutoConfigureMockMvc
class ApiTest(@Autowired val mvc: MockMvc, @Autowired val mapper: JsonMapper) {
    /** The valid request with some fields replaced; a null value removes the field. */
    private fun with(changes: String): String {
        val request = mapper.readTree(VALID_REQUEST) as ObjectNode
        mapper.readTree(changes).properties().forEach { (name, value) -> if (value.isNull) request.remove(name) else request.set(name, value) }
        return request.toString()
    }

    private fun post(path: String, json: String) = mvc.post(path) { contentType = MediaType.APPLICATION_JSON; content = json }

    private fun patch(path: String, json: String) = mvc.patch(path) { contentType = MediaType.APPLICATION_JSON; content = json }

    /** Asserts a 422 problem response and returns its sorted error locations. */
    private fun ResultActionsDsl.errorLocations(): List<String> {
        andExpect {
            status { isUnprocessableContent() }
            content { contentType(MediaType.APPLICATION_PROBLEM_JSON) }
        }
        val problem = mapper.readValue(andReturn().response.contentAsString, ErrorModel::class.java)
        return problem.errors.orEmpty().map { it.location }.sorted()
    }

    @Test
    fun `lists programs`() {
        mvc.get("/api/programs").andExpect {
            status { isOk() }
            content {
                json(
                    """{"programs": [
                      {"id": "bank-a", "name": "Bank A", "annualRate": "6.00", "minDownPaymentPercent": "20.00", "propertyTypes": ["new_building"], "familyProgramOnly": true},
                      {"id": "bank-b", "name": "Bank B", "annualRate": "12.00", "minDownPaymentPercent": "30.00", "propertyTypes": [], "familyProgramOnly": false},
                      {"id": "bank-c", "name": "Bank C", "annualRate": "14.00", "minDownPaymentPercent": "15.00", "propertyTypes": [], "familyProgramOnly": false}
                    ]}""",
                    JsonCompareMode.STRICT,
                )
            }
        }
    }

    @Test
    fun `calculates offers`() {
        post("/api/calculate", VALID_REQUEST).andExpect {
            status { isOk() }
            content {
                json(
                    """{"offers": [
                      {"programId": "bank-a", "programName": "Bank A", "available": true, "annualRate": "6.00", "loanAmount": "8000000.00", "reasons": [],
                       "payment": {"monthly": "57314.48", "total": "13755475.20", "overpayment": "5755475.20"}},
                      {"programId": "bank-b", "programName": "Bank B", "available": false, "annualRate": "12.00", "loanAmount": "8000000.00",
                       "reasons": [{"code": "down_payment_too_low", "message": "down payment must be at least 30% of the price (3000000.00)"}]},
                      {"programId": "bank-c", "programName": "Bank C", "available": true, "annualRate": "14.00", "loanAmount": "8000000.00", "reasons": [],
                       "payment": {"monthly": "99481.66", "total": "23875598.40", "overpayment": "15875598.40"}}
                    ]}""",
                    JsonCompareMode.STRICT,
                )
            }
        }
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(
        delimiter = '|',
        quoteCharacter = '\'',
        value = [
            // Stage 1: structure, checked against the Kotlin request type before binding.
            """term below minimum             | {"termYears":4}                                  | body.termYears""",
            """term above maximum             | {"termYears":31}                                 | body.termYears""",
            """unknown property type          | {"propertyType":"villa"}                         | body.propertyType""",
            """amount as JSON number          | {"price":10000000}                               | body.price""",
            """number as JSON string          | {"termYears":"20"}                               | body.termYears""",
            """negative amount                | {"downPayment":"-1"}                             | body.downPayment""",
            """three fractional digits        | {"price":"100.001"}                              | body.price""",
            """non-ASCII digits               | {"price":"١٠٠"}                                  | body.price""",
            """missing field                  | {"familyProgram":null}                           | body.familyProgram""",
            """unknown field                  | {"income":"1"}                                   | body.income""",
            """several structural errors      | {"termYears":3,"propertyType":"villa"}           | body.propertyType,body.termYears""",
            """every structural error at once | {"price":1,"termYears":"x","income":"1"}         | body.income,body.price,body.termYears""",
            // Business rules run only on structurally valid input.
            """structure is checked first     | {"termYears":3,"downPayment":"20000000"}         | body.termYears""",
            // Stage 2: business rules, checked by the domain code.
            """zero price                     | {"price":"0","downPayment":"0"}                  | body.downPayment,body.price""",
            """down payment equal to price    | {"downPayment":"10000000"}                       | body.downPayment""",
    ],
    )
    fun `rejects invalid calculations`(name: String, changes: String, expected: String) {
        assertEquals(expected.split(','), post("/api/calculate", with(changes)).errorLocations())
    }

    @Test
    fun `reports business errors in the problem format`() {
        post("/api/calculate", with("""{"downPayment":"10000000"}""")).andExpect {
            status { isUnprocessableContent() }
            content {
                json(
                    """{"status": 422, "title": "Unprocessable Entity", "detail": "validation failed",
                        "errors": [{"location": "body.downPayment", "message": "must be less than the property price", "value": "10000000"}]}""",
                    JsonCompareMode.STRICT,
                )
            }
        }
    }

    @Test
    @DirtiesContext
    fun `updates terms used by the next calculation`() {
        patch("/api/programs/bank-b", """{"annualRate":"5.5","minDownPaymentPercent":"20"}""").andExpect {
            status { isOk() }
            content {
                json(
                    """{"id": "bank-b", "name": "Bank B", "annualRate": "5.50", "minDownPaymentPercent": "20.00", "propertyTypes": [], "familyProgramOnly": false}""",
                    JsonCompareMode.STRICT,
                )
            }
        }
        post("/api/calculate", VALID_REQUEST).andExpect {
            jsonPath("$.offers[1].available") { value(true) }
            jsonPath("$.offers[1].annualRate") { value("5.50") }
        }
    }

    @Test
    fun `returns 404 for an unknown program`() {
        patch("/api/programs/missing", """{"annualRate":"5"}""").andExpect { status { isNotFound() } }
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(
        delimiter = '|',
        quoteCharacter = '\'',
        value = [
            """empty patch               | {}                   | body""",
            """rate out of pattern range | {"annualRate":"100"} | body.annualRate""",
            """rate as JSON number       | {"annualRate":5}     | body.annualRate""",
            """rate as null              | {"annualRate":null}  | body.annualRate""",
            """zero rate (business rule) | {"annualRate":"0"}   | body.annualRate""",
    ],
    )
    fun `rejects invalid updates`(name: String, body: String, expected: String) {
        assertEquals(listOf(expected), patch("/api/programs/bank-a", body).errorLocations())
    }

    @Test
    fun `rejects a too long program id`() {
        assertEquals(listOf("path.id"), patch("/api/programs/${"x".repeat(65)}", """{"annualRate":"5"}""").errorLocations())
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(delimiter = '|', value = ["malformed JSON | {\"price\":", "empty body | ''"])
    fun `answers 400 to a body that is not JSON`(name: String, body: String) {
        post("/api/calculate", body).andExpect {
            status { isBadRequest() }
            content { contentType(MediaType.APPLICATION_PROBLEM_JSON) }
            jsonPath("$.status") { value(400) }
        }
    }

    @ParameterizedTest
    @CsvSource("/docs, text/html", "/openapi.json, application/json", "/openapi.json.yaml, application/vnd.oai.openapi")
    fun `serves the docs`(path: String, contentType: String) {
        mvc.get(path).andExpect {
            status { isOk() }
            content { contentTypeCompatibleWith(contentType) }
        }
    }

    @Test
    fun `serves YAML at the conventional path`() { // MockMvc records forwards instead of following them
        mvc.get("/openapi.yaml").andExpect { forwardedUrl("/openapi.json.yaml") }
    }

    // The committed contract must match the code; regenerate it with `make kotlin-openapi`.
    @Test
    fun `openapi file is up to date`() {
        val generated = mvc.get("/openapi.json").andReturn().response.contentAsString
        assertEquals(mapper.readTree(File("openapi.json")), mapper.readTree(generated), "openapi.json is out of date: run `make kotlin-openapi`")
    }
}
