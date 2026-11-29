using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using MortgageLab.Api;

namespace MortgageLab.Tests;

public sealed class ApiTests : IDisposable
{
    private readonly WebApplicationFactory<Program> _factory = new(); // a fresh app and store per test
    private readonly HttpClient _client;

    public ApiTests() => _client = _factory.CreateClient();

    public void Dispose() => _factory.Dispose();

    private const string ValidRequest =
        """{"price":"10000000","downPayment":"2000000","termYears":20,"propertyType":"new_building","familyProgram":true}""";

    /// <summary>The valid request with some fields replaced; a null value removes the field.</summary>
    private static string With(string changes)
    {
        var request = JsonNode.Parse(ValidRequest)!.AsObject();
        foreach (var (name, value) in JsonNode.Parse(changes)!.AsObject().ToList())
        {
            if (value is null) request.Remove(name);
            else request[name] = value.DeepClone();
        }
        return request.ToJsonString();
    }

    private Task<HttpResponseMessage> Send(HttpMethod method, string path, string json) =>
        _client.SendAsync(new(method, path) { Content = new StringContent(json, Encoding.UTF8, "application/json") });

    private static async Task AssertJson(HttpResponseMessage response, HttpStatusCode status, string expected)
    {
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Equal(status, response.StatusCode);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(expected), JsonNode.Parse(body)), $"body mismatch\n got: {body}\nwant: {expected}");
    }

    /// <summary>Asserts a 422 problem response and returns its sorted error locations.</summary>
    private static async Task<string[]> ErrorLocations(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal(ErrorModel.ContentType, response.Content.Headers.ContentType?.MediaType);
        var problem = await response.Content.ReadFromJsonAsync<ErrorModel>(TestContext.Current.CancellationToken);
        return [.. problem!.Errors!.Select(e => e.Location).Order(StringComparer.Ordinal)];
    }

    [Fact]
    public async Task Lists_programs() => await AssertJson(
        await _client.GetAsync("/api/programs", TestContext.Current.CancellationToken), HttpStatusCode.OK, """
        {"programs": [
          {"id": "bank-a", "name": "Bank A", "annualRate": "6.00", "minDownPaymentPercent": "20.00", "propertyTypes": ["new_building"], "familyProgramOnly": true},
          {"id": "bank-b", "name": "Bank B", "annualRate": "12.00", "minDownPaymentPercent": "30.00", "propertyTypes": [], "familyProgramOnly": false},
          {"id": "bank-c", "name": "Bank C", "annualRate": "14.00", "minDownPaymentPercent": "15.00", "propertyTypes": [], "familyProgramOnly": false}
        ]}
        """);

    [Fact]
    public async Task Calculates_offers() => await AssertJson(await Send(HttpMethod.Post, "/api/calculate", ValidRequest), HttpStatusCode.OK, """
        {"offers": [
          {"programId": "bank-a", "programName": "Bank A", "available": true, "annualRate": "6.00", "loanAmount": "8000000.00", "reasons": [],
           "payment": {"monthly": "57314.48", "total": "13755475.20", "overpayment": "5755475.20"}},
          {"programId": "bank-b", "programName": "Bank B", "available": false, "annualRate": "12.00", "loanAmount": "8000000.00",
           "reasons": [{"code": "down_payment_too_low", "message": "down payment must be at least 30% of the price (3000000.00)"}]},
          {"programId": "bank-c", "programName": "Bank C", "available": true, "annualRate": "14.00", "loanAmount": "8000000.00", "reasons": [],
           "payment": {"monthly": "99481.66", "total": "23875598.40", "overpayment": "15875598.40"}}
        ]}
        """);

    [Theory]
    // Stage 1: structure, checked against the C# request type before binding.
    [InlineData("term below minimum", """{"termYears":4}""", "body.termYears")]
    [InlineData("term above maximum", """{"termYears":31}""", "body.termYears")]
    [InlineData("unknown property type", """{"propertyType":"villa"}""", "body.propertyType")]
    [InlineData("amount as JSON number", """{"price":10000000}""", "body.price")]
    [InlineData("number as JSON string", """{"termYears":"20"}""", "body.termYears")]
    [InlineData("negative amount", """{"downPayment":"-1"}""", "body.downPayment")]
    [InlineData("three fractional digits", """{"price":"100.001"}""", "body.price")]
    [InlineData("non-ASCII digits", """{"price":"١٠٠"}""", "body.price")]
    [InlineData("missing field", """{"familyProgram":null}""", "body.familyProgram")]
    [InlineData("unknown field", """{"income":"1"}""", "body.income")]
    [InlineData("several structural errors", """{"termYears":3,"propertyType":"villa"}""", "body.propertyType,body.termYears")]
    [InlineData("every structural error at once", """{"price":1,"termYears":"x","income":"1"}""", "body.income,body.price,body.termYears")]
    // Business rules run only on structurally valid input.
    [InlineData("structure is checked first", """{"termYears":3,"downPayment":"20000000"}""", "body.termYears")]
    // Stage 2: business rules, checked by the domain code.
    [InlineData("zero price", """{"price":"0","downPayment":"0"}""", "body.downPayment,body.price")]
    [InlineData("down payment equal to price", """{"downPayment":"10000000"}""", "body.downPayment")]
    public async Task Rejects_invalid_calculations(string _, string changes, string expected) =>
        Assert.Equal(expected.Split(','), await ErrorLocations(await Send(HttpMethod.Post, "/api/calculate", With(changes))));

    [Fact]
    public async Task Reports_business_errors_in_the_problem_format() => await AssertJson(
        await Send(HttpMethod.Post, "/api/calculate", With("""{"downPayment":"10000000"}""")), HttpStatusCode.UnprocessableEntity, """
        {"status": 422, "title": "Unprocessable Entity", "detail": "validation failed",
         "errors": [{"location": "body.downPayment", "message": "must be less than the property price", "value": "10000000"}]}
        """);

    [Fact]
    public async Task Updates_terms_used_by_the_next_calculation()
    {
        await AssertJson(await Send(HttpMethod.Patch, "/api/programs/bank-b", """{"annualRate":"5.5","minDownPaymentPercent":"20"}"""), HttpStatusCode.OK, """
            {"id": "bank-b", "name": "Bank B", "annualRate": "5.50", "minDownPaymentPercent": "20.00", "propertyTypes": [], "familyProgramOnly": false}
            """);

        var calculation = await (await Send(HttpMethod.Post, "/api/calculate", ValidRequest)).Content.ReadFromJsonAsync<JsonObject>(TestContext.Current.CancellationToken);
        var bankB = calculation!["offers"]![1]!;
        Assert.Equal((true, "5.50"), (bankB["available"]!.GetValue<bool>(), bankB["annualRate"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Returns_404_for_an_unknown_program() =>
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Patch, "/api/programs/missing", """{"annualRate":"5"}""")).StatusCode);

    [Theory]
    [InlineData("empty patch", "{}", "body")]
    [InlineData("rate out of pattern range", """{"annualRate":"100"}""", "body.annualRate")]
    [InlineData("rate as JSON number", """{"annualRate":5}""", "body.annualRate")]
    [InlineData("rate as null", """{"annualRate":null}""", "body.annualRate")]
    [InlineData("zero rate (business rule)", """{"annualRate":"0"}""", "body.annualRate")]
    public async Task Rejects_invalid_updates(string _, string body, string expected) =>
        Assert.Equal([expected], await ErrorLocations(await Send(HttpMethod.Patch, "/api/programs/bank-a", body)));

    [Fact]
    public async Task Rejects_a_too_long_program_id() =>
        Assert.Equal(["path.id"], await ErrorLocations(await Send(HttpMethod.Patch, $"/api/programs/{new string('x', 65)}", """{"annualRate":"5"}""")));

    // Responses must read back into the contract types under strict JSON rules.
    [Fact]
    public async Task Responses_match_the_contract_types()
    {
        var strict = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower) },
            UnmappedMemberHandling = System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow,
            RespectNullableAnnotations = true,
        };
        var ct = TestContext.Current.CancellationToken;

        Assert.NotNull(await (await _client.GetAsync("/api/programs", ct)).Content.ReadFromJsonAsync<ProgramList>(strict, ct));
        Assert.NotNull(await (await Send(HttpMethod.Post, "/api/calculate", With("""{"downPayment":"0","propertyType":"secondary"}"""))).Content.ReadFromJsonAsync<CalculateResponse>(strict, ct));
        Assert.NotNull(await (await Send(HttpMethod.Patch, "/api/programs/bank-c", """{"annualRate":"9.99"}""")).Content.ReadFromJsonAsync<ProgramDto>(strict, ct));
        Assert.NotNull(await (await Send(HttpMethod.Patch, "/api/programs/missing", """{"annualRate":"5"}""")).Content.ReadFromJsonAsync<ErrorModel>(strict, ct));
    }

    [Theory]
    [InlineData("/docs", "text/html")]
    [InlineData("/openapi.json", "application/json")]
    [InlineData("/openapi.yaml", "text/plain+yaml")] // what ASP.NET Core 10 sends for YAML
    public async Task Serves_the_docs(string path, string contentType)
    {
        var response = await _client.GetAsync(path, TestContext.Current.CancellationToken);
        Assert.Equal((HttpStatusCode.OK, contentType), (response.StatusCode, response.Content.Headers.ContentType?.MediaType));
    }

    // The committed contract must match the code; regenerate it with `make dotnet-openapi`.
    [Fact]
    public async Task Openapi_file_is_up_to_date()
    {
        var generated = await _client.GetStringAsync("/openapi.json", TestContext.Current.CancellationToken);
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(root.FullName, "MortgageLab.slnx"))) root = root.Parent!;
        var committed = await File.ReadAllTextAsync(Path.Combine(root.FullName, "openapi.json"), TestContext.Current.CancellationToken);

        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(committed), JsonNode.Parse(generated)), "openapi.json is out of date: run `make dotnet-openapi`");
    }
}
