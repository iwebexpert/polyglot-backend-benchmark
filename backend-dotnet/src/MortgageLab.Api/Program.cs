// The Mortgage Lab API on ASP.NET Core (Minimal APIs).
//
//   dotnet run --project src/MortgageLab.Api            start the server (docs at /docs)
//   dotnet run --project src/MortgageLab.Api -- openapi print the OpenAPI document and exit
using System.Text.Json;
using System.Text.Json.Serialization;
using MortgageLab.Api;
using Scalar.AspNetCore;

var exportSpec = args is ["openapi", ..];
var builder = WebApplication.CreateBuilder(args);

builder.Services.ConfigureHttpJsonOptions(options =>
{
    var json = options.SerializerOptions;
    json.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.SnakeCaseLower)); // NewBuilding → "new_building"
    // ASP.NET Core's web defaults are lenient; the contract is strict, as in the other backends.
    json.PropertyNameCaseInsensitive = false;          // "Price" is not "price"
    json.NumberHandling = JsonNumberHandling.Strict;   // "20" is not 20
    json.RespectNullableAnnotations = true;            // non-nullable means not null
});
builder.Services.AddOpenApi(options => OpenApi.Configure(options)); // a lambda: XML doc comments are wired in by intercepting this call
builder.Services.AddExceptionHandler<ProblemHandler>();
builder.Services.AddProblemDetails();
builder.Services.AddSingleton<ProgramStore>();
if (exportSpec)
{
    builder.WebHost.UseUrls("http://127.0.0.1:0"); // any free port, only for this process
    builder.Logging.ClearProviders();               // stdout carries the document only
}

var app = builder.Build();

app.UseExceptionHandler();
app.UseRequestValidation();

app.MapOpenApi("/openapi.json");
app.MapOpenApi("/openapi.yaml");
app.MapScalarApiReference("/docs", options => options
    .WithTitle("Mortgage Lab API (.NET)")
    .WithOpenApiRoutePattern("/openapi.json")
    .DisableAgent()        // self-contained docs, as in the Go and NestJS backends:
    .DisableTelemetry()    // no AI chat, telemetry or hosted-service toolbar
    .HideDeveloperTools());
app.MapMortgageApi();

if (exportSpec)
{
    await app.StartAsync();
    using var http = new HttpClient { BaseAddress = new Uri(app.Urls.First()) };
    Console.Write(await http.GetStringAsync("/openapi.json"));
    await app.StopAsync();
    return;
}

app.Run();
