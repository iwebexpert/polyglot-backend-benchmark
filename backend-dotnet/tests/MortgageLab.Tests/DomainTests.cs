using MortgageLab.Domain;

namespace MortgageLab.Tests;

public class AnnuityTests
{
    // Expected values come from an independent implementation (Python decimal,
    // 60 significant digits, ROUND_HALF_UP), not from this code.
    [Theory]
    [InlineData("textbook 100k at 6% for 30y", "100000", "6", 360, "599.55", "215838.00", "115838.00")]
    [InlineData("8M at 6% for 20y", "8000000", "6", 240, "57314.48", "13755475.20", "5755475.20")]
    [InlineData("8M at 14% for 20y, non-terminating rate", "8000000", "14", 240, "99481.66", "23875598.40", "15875598.40")]
    [InlineData("7M at 12% for 30y", "7000000", "12", 360, "72002.88", "25921036.80", "18921036.80")]
    [InlineData("rounds up from .xx5066", "4250000", "14", 60, "98890.07", "5933404.20", "1683404.20")]
    [InlineData("tiny rate", "1000000", "0.01", 12, "83337.85", "1000054.20", "54.20")]
    [InlineData("zero rate", "1200000", "0", 120, "10000.00", "1200000.00", "0.00")]
    // 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding would give 1.66).
    [InlineData("exact tie rounds away from zero", "99.90", "0", 60, "1.67", "100.20", "0.30")]
    public void Calculates_reference_payments(string _, string principal, string rate, int months, string monthly, string total, string overpayment)
    {
        var payment = Annuity.Calculate(decimal.Parse(principal), decimal.Parse(rate), months);

        Assert.Equal((monthly, total, overpayment), (Format.Money(payment.Monthly), Format.Money(payment.Total), Format.Money(payment.Overpayment)));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(Mortgage.MaxTermYears * 12 + 1)]
    public void Rejects_invalid_months(int months) =>
        Assert.Throws<ArgumentOutOfRangeException>(() => Annuity.Calculate(100_000m, 6m, months));
}

public class ApplicationChecksTests
{
    internal static readonly Application Valid = new(10_000_000m, 2_000_000m, 20, PropertyType.NewBuilding, FamilyProgram: true);

    internal static string[] InvalidFields(Action action)
    {
        try
        {
            action();
            return [];
        }
        catch (ValidationException e)
        {
            return [.. e.Errors.Select(error => error.Field)];
        }
    }

    public static TheoryData<string, Application, string[]> Cases => new()
    {
        { "valid", Valid, [] },
        { "zero down payment", Valid with { DownPayment = 0 }, [] },
        { "down payment one cent below price", Valid with { DownPayment = 9_999_999.99m }, [] },
        { "term at lower bound", Valid with { TermYears = Mortgage.MinTermYears }, [] },
        { "term at upper bound", Valid with { TermYears = Mortgage.MaxTermYears }, [] },

        { "term below lower bound", Valid with { TermYears = Mortgage.MinTermYears - 1 }, ["termYears"] },
        { "term above upper bound", Valid with { TermYears = Mortgage.MaxTermYears + 1 }, ["termYears"] },
        { "negative down payment", Valid with { DownPayment = -0.01m }, ["downPayment"] },
        { "down payment equal to price", Valid with { DownPayment = Valid.Price }, ["downPayment"] },
        { "unknown property type", Valid with { PropertyType = (PropertyType)42 }, ["propertyType"] },
        // Price 0 also makes the down payment not less than the price: both are reported.
        { "zero price", Valid with { Price = 0 }, ["price", "downPayment"] },
        {
            "every violation is reported",
            Valid with { Price = -1, DownPayment = -2, TermYears = 0, PropertyType = (PropertyType)42 },
            ["price", "downPayment", "termYears", "propertyType"]
        },
    };

    [Theory]
    [MemberData(nameof(Cases))]
    public void Validates_applications(string _, Application application, string[] expected) =>
        Assert.Equal(expected, InvalidFields(() => Mortgage.Calculate(application, [])));
}

public class EligibilityRulesTests
{
    private static readonly BankProgram Program = new("p", "P", 6m, 20m, [PropertyType.NewBuilding], FamilyProgramOnly: true);
    private static readonly Application Valid = ApplicationChecksTests.Valid;

    public static TheoryData<string, Rule, BankProgram, Application, ReasonCode?> Cases => new()
    {
        { "down payment exactly at minimum", EligibilityRules.MinDownPayment, Program, Valid, null },
        { "down payment one cent below minimum", EligibilityRules.MinDownPayment, Program, Valid with { DownPayment = 1_999_999.99m }, ReasonCode.DownPaymentTooLow },
        {
            "fractional minimum, just enough", EligibilityRules.MinDownPayment, Program with { MinDownPaymentPercent = 15.5m },
            Valid with { Price = 1_234_567.89m, DownPayment = 191_358.03m }, null
        },
        {
            "fractional minimum, one cent short", EligibilityRules.MinDownPayment, Program with { MinDownPaymentPercent = 15.5m },
            Valid with { Price = 1_234_567.89m, DownPayment = 191_358.02m }, ReasonCode.DownPaymentTooLow
        },
        { "allowed property type", EligibilityRules.AllowedPropertyType, Program, Valid, null },
        { "disallowed property type", EligibilityRules.AllowedPropertyType, Program, Valid with { PropertyType = PropertyType.Secondary }, ReasonCode.PropertyTypeNotAllowed },
        { "empty list allows any type", EligibilityRules.AllowedPropertyType, Program with { PropertyTypes = [] }, Valid with { PropertyType = PropertyType.Secondary }, null },
        { "family program met", EligibilityRules.FamilyProgramOnly, Program, Valid, null },
        { "family program not met", EligibilityRules.FamilyProgramOnly, Program, Valid with { FamilyProgram = false }, ReasonCode.FamilyProgramRequired },
        { "family program not required", EligibilityRules.FamilyProgramOnly, Program with { FamilyProgramOnly = false }, Valid with { FamilyProgram = false }, null },
    };

    [Theory]
    [MemberData(nameof(Cases))]
    public void Checks_one_condition(string _, Rule rule, BankProgram program, Application application, ReasonCode? expected) =>
        Assert.Equal(expected, rule(program, application)?.Code);

    [Fact]
    public void Reports_every_reason()
    {
        var application = Valid with { DownPayment = 1_000_000m, PropertyType = PropertyType.Secondary, FamilyProgram = false };

        var codes = EligibilityRules.Check(Mortgage.DefaultPrograms[0], application).Select(r => r.Code);

        Assert.Equal([ReasonCode.DownPaymentTooLow, ReasonCode.PropertyTypeNotAllowed, ReasonCode.FamilyProgramRequired], codes);
    }

    [Fact]
    public void Explains_the_required_down_payment() =>
        Assert.Equal(
            "down payment must be at least 30% of the price (3000000.00)",
            EligibilityRules.MinDownPayment(Program with { MinDownPaymentPercent = 30m }, Valid with { DownPayment = 1_000_000m })?.Message);
}

public class MortgageTests
{
    [Fact]
    public void Builds_an_offer_per_program()
    {
        // 10M price, 2M (20%) down, new building, family program, 20 years.
        var offers = Mortgage.Calculate(ApplicationChecksTests.Valid, Mortgage.DefaultPrograms);

        Assert.Equal(
            [
                ("bank-a", "8000000.00", "57314.48", ""),
                ("bank-b", "8000000.00", null, "DownPaymentTooLow"), // needs 30%
                ("bank-c", "8000000.00", "99481.66", ""),
            ],
            offers.Select(o => (o.Program.Id, Format.Money(o.LoanAmount), o.Payment is { } p ? Format.Money(p.Monthly) : null, string.Join(",", o.Reasons.Select(r => r.Code)))));
    }

    [Fact]
    public void Rejects_an_invalid_application() =>
        Assert.Equal(["downPayment"], ApplicationChecksTests.InvalidFields(() =>
            Mortgage.Calculate(ApplicationChecksTests.Valid with { DownPayment = 10_000_000m }, Mortgage.DefaultPrograms)));

    [Fact]
    public void Applies_valid_terms_without_touching_the_original()
    {
        var original = Mortgage.DefaultPrograms[0];

        var updated = original.WithTerms(new(AnnualRate: 5.5m));

        Assert.Equal((5.5m, 20m, 6m), (updated.AnnualRate, updated.MinDownPaymentPercent, original.AnnualRate));
    }

    [Fact]
    public void Rejects_invalid_terms() =>
        Assert.Equal(["annualRate", "minDownPaymentPercent"], ApplicationChecksTests.InvalidFields(() =>
            Mortgage.DefaultPrograms[0].WithTerms(new(AnnualRate: 0m, MinDownPaymentPercent: 100m))));
}
