package mortgagelab.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

@SpringBootTest
@AutoConfigureMockMvc
class ApiTest {
  private static final String VALID_REQUEST =
      """
      {"price":"10000000","downPayment":"2000000","termYears":20,"propertyType":"new_building",\
      "familyProgram":true}\
      """;

  @Autowired MockMvcTester mvc;
  @Autowired JsonMapper mapper;

  /** The valid request with some fields replaced; a null value removes the field. */
  private String with(String changes) {
    var request = (ObjectNode) mapper.readTree(VALID_REQUEST);
    for (var change : mapper.readTree(changes).properties()) {
      if (change.getValue().isNull()) {
        request.remove(change.getKey());
      } else {
        request.set(change.getKey(), change.getValue());
      }
    }
    return request.toString();
  }

  private MvcTestResult post(String path, String json) {
    return mvc.post().uri(path).contentType(MediaType.APPLICATION_JSON).content(json).exchange();
  }

  private MvcTestResult patch(String path, String json) {
    return mvc.patch().uri(path).contentType(MediaType.APPLICATION_JSON).content(json).exchange();
  }

  /** Asserts a 422 problem response and returns its sorted error locations. */
  private List<String> errorLocations(MvcTestResult result) throws IOException {
    assertThat(result)
        .hasStatus(HttpStatus.UNPROCESSABLE_CONTENT)
        .hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
    var errors = mapper.readTree(result.getResponse().getContentAsString()).get("errors");
    return StreamSupport.stream(errors.spliterator(), false)
        .map(error -> error.get("location").stringValue())
        .sorted()
        .toList();
  }

  @Test
  void listsPrograms() {
    assertThat(mvc.get().uri("/api/programs"))
        .hasStatusOk()
        .bodyJson()
        .isStrictlyEqualTo(
            """
            {"programs": [
              {"id": "bank-a", "name": "Bank A", "annualRate": "6.00", "minDownPaymentPercent": "20.00", "propertyTypes": ["new_building"], "familyProgramOnly": true},
              {"id": "bank-b", "name": "Bank B", "annualRate": "12.00", "minDownPaymentPercent": "30.00", "propertyTypes": [], "familyProgramOnly": false},
              {"id": "bank-c", "name": "Bank C", "annualRate": "14.00", "minDownPaymentPercent": "15.00", "propertyTypes": [], "familyProgramOnly": false}
            ]}\
            """);
  }

  @Test
  void calculatesOffers() {
    assertThat(post("/api/calculate", VALID_REQUEST))
        .hasStatusOk()
        .bodyJson()
        .isStrictlyEqualTo(
            """
            {"offers": [
              {"programId": "bank-a", "programName": "Bank A", "available": true, "annualRate": "6.00", "loanAmount": "8000000.00", "reasons": [],
               "payment": {"monthly": "57314.48", "total": "13755475.20", "overpayment": "5755475.20"}},
              {"programId": "bank-b", "programName": "Bank B", "available": false, "annualRate": "12.00", "loanAmount": "8000000.00",
               "reasons": [{"code": "down_payment_too_low", "message": "down payment must be at least 30% of the price (3000000.00)"}]},
              {"programId": "bank-c", "programName": "Bank C", "available": true, "annualRate": "14.00", "loanAmount": "8000000.00", "reasons": [],
               "payment": {"monthly": "99481.66", "total": "23875598.40", "overpayment": "15875598.40"}}
            ]}\
            """);
  }

  @ParameterizedTest(name = "{0}")
  @CsvSource(
      delimiter = '|',
      quoteCharacter = '\'',
      textBlock =
          """
          # Stage 1: structure, checked against the request record before binding.
          term below minimum             | {"termYears":4}                          | body.termYears
          term above maximum             | {"termYears":31}                         | body.termYears
          unknown property type          | {"propertyType":"villa"}                 | body.propertyType
          amount as JSON number          | {"price":10000000}                       | body.price
          number as JSON string          | {"termYears":"20"}                       | body.termYears
          negative amount                | {"downPayment":"-1"}                     | body.downPayment
          three fractional digits        | {"price":"100.001"}                      | body.price
          non-ASCII digits               | {"price":"١٠٠"}                          | body.price
          missing field                  | {"familyProgram":null}                   | body.familyProgram
          unknown field                  | {"income":"1"}                           | body.income
          several structural errors      | {"termYears":3,"propertyType":"villa"}   | body.propertyType,body.termYears
          every structural error at once | {"price":1,"termYears":"x","income":"1"} | body.income,body.price,body.termYears
          # Business rules run only on structurally valid input.
          structure is checked first     | {"termYears":3,"downPayment":"20000000"} | body.termYears
          # Stage 2: business rules, checked by the domain code.
          zero price                     | {"price":"0","downPayment":"0"}          | body.downPayment,body.price
          down payment equal to price    | {"downPayment":"10000000"}               | body.downPayment
          """)
  void rejectsInvalidCalculations(String name, String changes, String expected) throws IOException {
    assertEquals(
        List.of(expected.split(",")), errorLocations(post("/api/calculate", with(changes))));
  }

  @Test
  void reportsBusinessErrorsInTheProblemFormat() {
    assertThat(post("/api/calculate", with("{\"downPayment\":\"10000000\"}")))
        .hasStatus(HttpStatus.UNPROCESSABLE_CONTENT)
        .bodyJson()
        .isStrictlyEqualTo(
            """
            {"status": 422, "title": "Unprocessable Entity", "detail": "validation failed",
             "errors": [{"location": "body.downPayment", "message": "must be less than the property price", "value": "10000000"}]}\
            """);
  }

  @Test
  @DirtiesContext
  void updatesTermsUsedByTheNextCalculation() {
    assertThat(
            patch(
                "/api/programs/bank-b",
                "{\"annualRate\":\"5.5\",\"minDownPaymentPercent\":\"20\"}"))
        .hasStatusOk()
        .bodyJson()
        .isStrictlyEqualTo(
            """
            {"id": "bank-b", "name": "Bank B", "annualRate": "5.50", "minDownPaymentPercent": "20.00", "propertyTypes": [], "familyProgramOnly": false}\
            """);
    var offers = assertThat(post("/api/calculate", VALID_REQUEST)).bodyJson();
    offers.extractingPath("$.offers[1].available").isEqualTo(true);
    offers.extractingPath("$.offers[1].annualRate").isEqualTo("5.50");
  }

  @Test
  void returns404ForAnUnknownProgram() {
    assertThat(patch("/api/programs/missing", "{\"annualRate\":\"5\"}"))
        .hasStatus(HttpStatus.NOT_FOUND)
        .hasContentType(MediaType.APPLICATION_PROBLEM_JSON)
        .bodyJson()
        .isStrictlyEqualTo(
            """
            {"status": 404, "title": "Not Found", "detail": "program not found"}\
            """);
  }

  @Test
  void returns404ForAnUnknownPath() {
    assertThat(mvc.get().uri("/api/unknown"))
        .hasStatus(HttpStatus.NOT_FOUND)
        .hasContentType(MediaType.APPLICATION_PROBLEM_JSON)
        .bodyJson()
        .isStrictlyEqualTo(
            """
            {"status": 404, "title": "Not Found", "detail": "no such endpoint"}\
            """);
  }

  @ParameterizedTest(name = "{0}")
  @CsvSource(
      delimiter = '|',
      quoteCharacter = '\'',
      textBlock =
          """
          empty patch               | {}                   | body
          rate out of pattern range | {"annualRate":"100"} | body.annualRate
          rate as JSON number       | {"annualRate":5}     | body.annualRate
          rate as null              | {"annualRate":null}  | body.annualRate
          zero rate (business rule) | {"annualRate":"0"}   | body.annualRate
          """)
  void rejectsInvalidUpdates(String name, String body, String expected) throws IOException {
    assertEquals(List.of(expected), errorLocations(patch("/api/programs/bank-a", body)));
  }

  @Test
  void rejectsATooLongProgramId() throws IOException {
    var id = "x".repeat(65);
    assertEquals(
        List.of("path.id"), errorLocations(patch("/api/programs/" + id, "{\"annualRate\":\"5\"}")));
  }

  @ParameterizedTest
  @ValueSource(strings = {"{bad", ""})
  void rejectsMalformedJson(String body) {
    assertThat(post("/api/calculate", body))
        .hasStatus(HttpStatus.BAD_REQUEST)
        .hasContentType(MediaType.APPLICATION_PROBLEM_JSON)
        .bodyJson()
        .extractingPath("$.detail")
        .isEqualTo("malformed JSON");
  }

  @ParameterizedTest
  @CsvSource({
    "/docs, text/html",
    "/openapi.json, application/json",
    "/openapi.yaml, application/yaml"
  })
  void servesTheDocs(String path, String contentType) {
    assertThat(mvc.get().uri(path)).hasStatusOk().contentType().isCompatibleWith(contentType);
  }

  // The committed contract must match the code; regenerate it with `make java-openapi`.
  @Test
  void openapiFileIsUpToDate() throws IOException {
    var served = mvc.get().uri("/openapi.json").exchange().getResponse().getContentAsString();
    assertEquals(
        mapper.readTree(Files.readString(Path.of("openapi.json"))),
        mapper.readTree(served),
        "openapi.json is out of date: run `make java-openapi`");
  }
}
