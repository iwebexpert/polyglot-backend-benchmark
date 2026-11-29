using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using MortgageLab.Domain;

namespace MortgageLab.Api;

// The API contract: the C# types the OpenAPI document is built from.

// ---------------------------------------------------------------------------
// Wire types. Decimals travel as JSON strings: JavaScript parses JSON numbers
// into binary floats, which cannot hold amounts like 0.1 exactly. Each type
// knows its pattern, so validation and OpenAPI share one definition.
// ---------------------------------------------------------------------------

/// <summary>A decimal that is a JSON string on the wire.</summary>
public interface IDecimalString<TSelf> where TSelf : struct, IDecimalString<TSelf>
{
    static abstract string Pattern { get; }
    static abstract string Description { get; }
    static abstract string Example { get; }
    static abstract TSelf Create(decimal value);
    decimal Value { get; }
    string ToJson();
}

[JsonConverter(typeof(DecimalStringConverter<MoneyInput>))]
public readonly record struct MoneyInput(decimal Value) : IDecimalString<MoneyInput>
{
    public static string Pattern => @"^\d{1,12}(\.\d{1,2})?$";
    public static string Description => "Non-negative amount in US dollars: a decimal string with up to 12 integer and 2 fractional digits.";
    public static string Example => "500000.00";
    public static MoneyInput Create(decimal value) => new(value);
    public string ToJson() => Format.Plain(Value);
}

[JsonConverter(typeof(DecimalStringConverter<Money>))]
public readonly record struct Money(decimal Value) : IDecimalString<Money>
{
    public static string Pattern => @"^-?\d+\.\d{2}$";
    public static string Description => "Amount in US dollars: a decimal string with exactly 2 fractional digits.";
    public static string Example => "2398.20";
    public static Money Create(decimal value) => new(value);
    public string ToJson() => Format.Money(Value);
}

[JsonConverter(typeof(DecimalStringConverter<Percent>))]
public readonly record struct Percent(decimal Value) : IDecimalString<Percent>
{
    public static string Pattern => @"^\d{1,2}(\.\d{1,2})?$";
    public static string Description => "Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.";
    public static string Example => "6.00";
    public static Percent Create(decimal value) => new(value);
    public string ToJson() => Format.Money(Value);
}

public sealed class InvalidDecimalStringException(string message) : JsonException(message);

public sealed class DecimalStringConverter<T> : JsonConverter<T> where T : struct, IDecimalString<T>
{
    // ECMAScript semantics: \d is [0-9] as in Go and JavaScript, not any Unicode digit.
    private static readonly Regex Pattern = new(T.Pattern, RegexOptions.ECMAScript);

    public override T Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
        reader.TokenType == JsonTokenType.String && reader.GetString() is { } text && Pattern.IsMatch(text)
            ? T.Create(decimal.Parse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture))
            : throw new InvalidDecimalStringException($"expected a decimal string matching {T.Pattern}");

    public override void Write(Utf8JsonWriter writer, T value, JsonSerializerOptions options) =>
        writer.WriteStringValue(value.ToJson());
}

// ---------------------------------------------------------------------------
// Programs.
// ---------------------------------------------------------------------------

public sealed record ProgramDto
{
    /// <example>bank-a</example>
    public required string Id { get; init; }

    /// <example>Bank A</example>
    public required string Name { get; init; }

    /// <summary>Annual interest rate, %.</summary>
    public required Percent AnnualRate { get; init; }

    /// <summary>Minimum down payment, % of the property price.</summary>
    /// <example>"20.00"</example>
    public required Percent MinDownPaymentPercent { get; init; }

    /// <summary>Allowed property types; empty means any.</summary>
    public required IReadOnlyList<PropertyType> PropertyTypes { get; init; }

    /// <summary>Only for borrowers who meet the family program conditions.</summary>
    public required bool FamilyProgramOnly { get; init; }
}

public sealed record ProgramList
{
    public required IReadOnlyList<ProgramDto> Programs { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record UpdateProgramRequest : IValidatableObject
{
    /// <summary>New annual interest rate, %. Must be greater than 0.</summary>
    /// <example>"5.50"</example>
    public Percent? AnnualRate { get; init; }

    /// <summary>New minimum down payment, % of the property price.</summary>
    /// <example>"15.00"</example>
    public Percent? MinDownPaymentPercent { get; init; }

    public IEnumerable<ValidationResult> Validate(ValidationContext context)
    {
        if (AnnualRate is null && MinDownPaymentPercent is null)
            yield return new ValidationResult("expected at least one property");
    }
}

// ---------------------------------------------------------------------------
// Calculation.
// ---------------------------------------------------------------------------

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CalculateRequest
{
    /// <summary>Property price. Must be greater than 0.</summary>
    /// <example>"500000"</example>
    public required MoneyInput Price { get; init; }

    /// <summary>Down payment. Must be less than the price.</summary>
    /// <example>"100000"</example>
    public required MoneyInput DownPayment { get; init; }

    /// <summary>Loan term in years.</summary>
    /// <example>30</example>
    [Range(Mortgage.MinTermYears, Mortgage.MaxTermYears, ErrorMessage = "expected number between {1} and {2}")]
    public required int TermYears { get; init; }

    /// <example>"new_building"</example>
    public required PropertyType PropertyType { get; init; }

    /// <summary>The borrower meets the family mortgage program conditions.</summary>
    /// <example>true</example>
    public required bool FamilyProgram { get; init; }
}

public sealed record CalculateResponse
{
    /// <summary>One offer per program, in program order.</summary>
    public required IReadOnlyList<OfferDto> Offers { get; init; }
}

public sealed record OfferDto
{
    /// <example>bank-a</example>
    public required string ProgramId { get; init; }

    /// <example>Bank A</example>
    public required string ProgramName { get; init; }

    public required bool Available { get; init; }

    /// <summary>Annual interest rate, %.</summary>
    public required Percent AnnualRate { get; init; }

    /// <summary>Price minus down payment.</summary>
    /// <example>"400000.00"</example>
    public required Money LoanAmount { get; init; }

    /// <summary>Present only when the program is available.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public PaymentDto? Payment { get; init; }

    /// <summary>Why the program is unavailable; empty when available.</summary>
    public required IReadOnlyList<Reason> Reasons { get; init; }
}

public sealed record PaymentDto
{
    /// <summary>Monthly annuity payment.</summary>
    public required Money Monthly { get; init; }

    /// <summary>Sum of all payments.</summary>
    /// <example>"863352.00"</example>
    public required Money Total { get; init; }

    /// <summary>Total minus loan amount.</summary>
    /// <example>"463352.00"</example>
    public required Money Overpayment { get; init; }
}

// ---------------------------------------------------------------------------
// Mapping between the contract and the domain.
// ---------------------------------------------------------------------------

public static class Mapping
{
    public static Application ToDomain(this CalculateRequest r) =>
        new(r.Price.Value, r.DownPayment.Value, r.TermYears, r.PropertyType, r.FamilyProgram);

    public static TermsUpdate ToDomain(this UpdateProgramRequest r) =>
        new(r.AnnualRate?.Value, r.MinDownPaymentPercent?.Value);

    public static ProgramDto ToDto(this BankProgram p) => new()
    {
        Id = p.Id,
        Name = p.Name,
        AnnualRate = new(p.AnnualRate),
        MinDownPaymentPercent = new(p.MinDownPaymentPercent),
        PropertyTypes = p.PropertyTypes,
        FamilyProgramOnly = p.FamilyProgramOnly,
    };

    public static OfferDto ToDto(this Offer o) => new()
    {
        ProgramId = o.Program.Id,
        ProgramName = o.Program.Name,
        Available = o.Available,
        AnnualRate = new(o.Program.AnnualRate),
        LoanAmount = new(o.LoanAmount),
        Payment = o.Payment is { } p ? new() { Monthly = new(p.Monthly), Total = new(p.Total), Overpayment = new(p.Overpayment) } : null,
        Reasons = o.Reasons,
    };
}
