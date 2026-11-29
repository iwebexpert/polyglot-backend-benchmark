using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Options;
using MortgageLab.Domain;
using BusinessRuleViolation = MortgageLab.Domain.ValidationException; // DataAnnotations has a ValidationException too

namespace MortgageLab.Api;

// Errors: RFC 9457 problem details in the same shape as the Go (Huma) API.

/// <param name="Location">Where the error occurred, e.g. 'body.price' or 'path.id'.</param>
/// <param name="Message">Error message text.</param>
/// <param name="Value">The value at the given location.</param>
public sealed record ErrorDetail(
    string Location,
    string Message,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] object? Value = null);

public sealed record ErrorModel(
    int Status,
    string Title,
    string Detail,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ErrorDetail>? Errors = null)
{
    public const string ContentType = "application/problem+json";

    public static ErrorModel Of(int status, string detail, IReadOnlyList<ErrorDetail>? errors = null) =>
        new(status, ReasonPhrases.GetReasonPhrase(status), detail, errors);

    public Task WriteAsync(HttpContext context) =>
        Results.Json(this, statusCode: Status, contentType: ContentType).ExecuteAsync(context);
}

public sealed class RequestValidationException(IReadOnlyList<ErrorDetail> errors) : Exception("validation failed")
{
    public IReadOnlyList<ErrorDetail> Errors { get; } = errors;
}

/// <summary>Turns every exception into an <c>application/problem+json</c> response.</summary>
public sealed class ProblemHandler(ILogger<ProblemHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext context, Exception exception, CancellationToken cancellationToken)
    {
        var problem = exception switch
        {
            RequestValidationException e => ErrorModel.Of(422, "validation failed", e.Errors),
            BusinessRuleViolation e => ErrorModel.Of(422, "validation failed", [.. e.Errors.Select(ToDetail)]),
            ProgramNotFoundException e => ErrorModel.Of(404, e.Message),
            BadHttpRequestException e => ErrorModel.Of(e.StatusCode, e.Message),
            _ => null,
        };
        if (problem is null)
        {
            // Unknown errors are logged, never sent to the client.
            logger.LogError(exception, "Request failed");
            problem = ErrorModel.Of(500, "internal error");
        }
        await problem.WriteAsync(context);
        return true;
    }

    private static ErrorDetail ToDetail(FieldError e) => new(
        e.Field is "" ? "body" : $"body.{e.Field}",
        e.Message,
        e.Value switch
        {
            decimal d => Format.Plain(d),
            PropertyType t => t.Code,
            var v => v,
        });
}

/// <summary>
/// System.Text.Json stops at the first problem in a JSON body, and DataAnnotations
/// see only objects that were bound successfully. To report every problem at once,
/// as Huma (Go) and Zod (NestJS) do, a JSON body is checked against its C# request
/// type before model binding: unknown and missing properties, JSON types, then the
/// DataAnnotations and IValidatableObject rules of that type.
/// </summary>
public static class RequestValidation
{
    public static IApplicationBuilder UseRequestValidation(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        var bodyType = context.GetEndpoint()?.Metadata.GetMetadata<IAcceptsMetadata>()?.RequestType;
        if (bodyType is null)
        {
            await next(context);
            return;
        }

        var options = context.RequestServices.GetRequiredService<IOptions<JsonOptions>>().Value.SerializerOptions;
        context.Request.EnableBuffering();
        try
        {
            using var document = await JsonDocument.ParseAsync(context.Request.Body, cancellationToken: context.RequestAborted);
            var errors = Validate(document.RootElement, bodyType, options);
            if (errors.Count > 0)
            {
                await ErrorModel.Of(422, "validation failed", errors).WriteAsync(context);
                return;
            }
        }
        catch (JsonException e)
        {
            await ErrorModel.Of(400, $"malformed JSON: {e.Message}").WriteAsync(context);
            return;
        }

        context.Request.Body.Position = 0; // binding reads the body again
        await next(context);
    });

    public static List<ErrorDetail> Validate(JsonElement body, Type type, JsonSerializerOptions options)
    {
        if (body.ValueKind != JsonValueKind.Object) return [new("body", "expected object")];

        var info = options.GetTypeInfo(type);
        var known = info.Properties.Select(p => p.Name).ToHashSet();
        List<ErrorDetail> errors =
        [
            .. body.EnumerateObject()
                .Where(member => !known.Contains(member.Name))
                .Select(member => new ErrorDetail($"body.{member.Name}", "unexpected property")),
        ];

        foreach (var property in info.Properties)
        {
            var location = $"body.{property.Name}";
            if (!body.TryGetProperty(property.Name, out var json))
            {
                if (property.IsRequired) errors.Add(new(location, "required property is missing"));
                continue;
            }
            if (!TryRead(json, property.PropertyType, options, out var value, out var error))
            {
                errors.Add(new(location, error));
                continue;
            }

            var attributes = property.AttributeProvider?.GetCustomAttributes(typeof(ValidationAttribute), inherit: true)
                .Cast<ValidationAttribute>() ?? [];
            List<ValidationResult> results = [];
            if (!Validator.TryValidateValue(value!, new ValidationContext(value!) { DisplayName = property.Name }, results, attributes))
                errors.AddRange(results.Select(r => new ErrorDetail(location, r.ErrorMessage ?? "invalid value", JsonValue(json))));
        }

        if (errors.Count == 0 && body.Deserialize(type, options) is IValidatableObject whole)
            errors.AddRange(whole.Validate(new ValidationContext(whole)).Select(r => new ErrorDetail("body", r.ErrorMessage ?? "invalid value")));

        return errors;
    }

    private static bool TryRead(JsonElement json, Type type, JsonSerializerOptions options, out object? value, out string error)
    {
        (value, error) = (null, "");
        try
        {
            value = json.ValueKind == JsonValueKind.Null ? null : json.Deserialize(type, options);
        }
        catch (InvalidDecimalStringException e)
        {
            error = e.Message;
            return false;
        }
        catch (JsonException) { }

        if (value is not null) return true;
        error = Expected(Nullable.GetUnderlyingType(type) ?? type);
        return false;
    }

    private static string Expected(Type type) => type switch
    {
        _ when type == typeof(int) => "expected integer",
        _ when type == typeof(bool) => "expected boolean",
        { IsEnum: true } => "expected one of: " + string.Join(", ", Enum.GetNames(type).Select(JsonNamingPolicy.SnakeCaseLower.ConvertName)),
        _ => "invalid value",
    };

    private static object? JsonValue(JsonElement json) => json.ValueKind switch
    {
        JsonValueKind.String => json.GetString(),
        JsonValueKind.Number => json.TryGetInt64(out var n) ? n : json.GetRawText(),
        _ => json.GetRawText(),
    };
}
