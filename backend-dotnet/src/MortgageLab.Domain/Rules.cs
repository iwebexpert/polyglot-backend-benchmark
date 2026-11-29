using System.Collections.Immutable;

namespace MortgageLab.Domain;

// ---------------------------------------------------------------------------
// Input validation: the input itself is wrong, the request must be rejected.
// ---------------------------------------------------------------------------

/// <summary>One invalid input field. <c>Field</c> is the name API clients see; empty means the whole input.</summary>
public sealed record FieldError(string Field, string Message, object? Value = null);

/// <summary>Lists every rule an input violates.</summary>
public sealed class ValidationException(IReadOnlyList<FieldError> errors)
    : Exception("validation failed: " + string.Join("; ", errors.Select(e => $"{e.Field}: {e.Message}")))
{
    public IReadOnlyList<FieldError> Errors { get; } = errors;
}

/// <summary>One validation rule. Returns null when the value passes.</summary>
public delegate FieldError? Check<in T>(T value);

public static class ApplicationChecks
{
    public static FieldError? PricePositive(Application a) =>
        a.Price > 0 ? null : new("price", "must be greater than 0", a.Price);

    public static FieldError? DownPaymentNotNegative(Application a) =>
        a.DownPayment < 0 ? new("downPayment", "must not be negative", a.DownPayment) : null;

    public static FieldError? DownPaymentBelowPrice(Application a) =>
        a.DownPayment < a.Price ? null : new("downPayment", "must be less than the property price", a.DownPayment);

    public static FieldError? TermWithinLimits(Application a) =>
        a.TermYears is >= Mortgage.MinTermYears and <= Mortgage.MaxTermYears
            ? null
            : new("termYears", $"must be within {Mortgage.MinTermYears}..{Mortgage.MaxTermYears} years", a.TermYears);

    // C# enums are open: any int fits, so the domain checks the value is a known one.
    public static FieldError? KnownPropertyType(Application a) =>
        Enum.IsDefined(a.PropertyType) ? null : new("propertyType", "unknown property type", a.PropertyType);

    public static ImmutableArray<Check<Application>> All { get; } =
        [PricePositive, DownPaymentNotNegative, DownPaymentBelowPrice, TermWithinLimits, KnownPropertyType];
}

public static class ProgramChecks
{
    public static FieldError? AnnualRateInRange(BankProgram p) =>
        p.AnnualRate is > 0 and < 100
            ? null
            : new("annualRate", "must be greater than 0 and less than 100", p.AnnualRate);

    public static FieldError? MinDownPaymentInRange(BankProgram p) =>
        p.MinDownPaymentPercent is >= 0 and < 100
            ? null
            : new("minDownPaymentPercent", "must be at least 0 and less than 100", p.MinDownPaymentPercent);

    public static ImmutableArray<Check<BankProgram>> All { get; } = [AnnualRateInRange, MinDownPaymentInRange];
}

public static class Validation
{
    /// <summary>Runs all checks and throws <see cref="ValidationException"/> listing every violation.</summary>
    public static void Validate<T>(T value, IEnumerable<Check<T>> checks)
    {
        List<FieldError> errors = [.. checks.Select(check => check(value)).OfType<FieldError>()];
        if (errors.Count > 0) throw new ValidationException(errors);
    }
}

// ---------------------------------------------------------------------------
// Eligibility: the input is valid, but a particular program cannot be offered.
// ---------------------------------------------------------------------------

/// <summary>One eligibility condition. Returns null when the condition holds.</summary>
public delegate Reason? Rule(BankProgram program, Application application);

public static class EligibilityRules
{
    public static Reason? MinDownPayment(BankProgram p, Application a)
    {
        // DownPayment / Price >= Min / 100, rewritten without division to stay exact.
        if (a.DownPayment * 100 >= a.Price * p.MinDownPaymentPercent) return null;

        var required = Math.Round(a.Price * p.MinDownPaymentPercent / 100, Annuity.MoneyScale, MidpointRounding.ToPositiveInfinity);
        return new(ReasonCode.DownPaymentTooLow,
            $"down payment must be at least {Format.Plain(p.MinDownPaymentPercent)}% of the price ({Format.Money(required)})");
    }

    public static Reason? AllowedPropertyType(BankProgram p, Application a) =>
        p.PropertyTypes.IsEmpty || p.PropertyTypes.Contains(a.PropertyType)
            ? null
            : new(ReasonCode.PropertyTypeNotAllowed, "property type must be one of: " + string.Join(", ", p.PropertyTypes.Select(t => t.Code)));

    public static Reason? FamilyProgramOnly(BankProgram p, Application a) =>
        !p.FamilyProgramOnly || a.FamilyProgram
            ? null
            : new(ReasonCode.FamilyProgramRequired, "available only to family program participants");

    public static ImmutableArray<Rule> All { get; } = [MinDownPayment, AllowedPropertyType, FamilyProgramOnly];

    /// <summary>Every reason the program is unavailable for a valid application; empty means available.</summary>
    public static ImmutableArray<Reason> Check(BankProgram program, Application application) =>
        [.. All.Select(rule => rule(program, application)).OfType<Reason>()];
}

/// <summary>Culture-independent decimal formatting shared by messages and the API.</summary>
public static class Format
{
    public static string Money(decimal value) => value.ToString("F2", System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>Shortest exact form: 20.00 → "20", 15.50 → "15.5".</summary>
    public static string Plain(decimal value) =>
        value.ToString("0.############################", System.Globalization.CultureInfo.InvariantCulture);
}
