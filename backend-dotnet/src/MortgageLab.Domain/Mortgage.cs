using System.Collections.Immutable;

namespace MortgageLab.Domain;

public static class Mortgage
{
    public const int MinTermYears = 5;
    public const int MaxTermYears = 30;

    /// <summary>The fictional programs the service starts with.</summary>
    public static ImmutableArray<BankProgram> DefaultPrograms { get; } =
    [
        new("bank-a", "Bank A", AnnualRate: 6m, MinDownPaymentPercent: 20m, [PropertyType.NewBuilding], FamilyProgramOnly: true),
        new("bank-b", "Bank B", AnnualRate: 12m, MinDownPaymentPercent: 30m, [], FamilyProgramOnly: false),
        new("bank-c", "Bank C", AnnualRate: 14m, MinDownPaymentPercent: 15m, [], FamilyProgramOnly: false),
    ];

    /// <summary>
    /// Validates the application and builds an offer for every program. Invalid input throws
    /// <see cref="ValidationException"/>. An unavailable program is not an error: it is an
    /// offer with reasons and without a payment.
    /// </summary>
    public static ImmutableArray<Offer> Calculate(Application application, IEnumerable<BankProgram> programs)
    {
        Validation.Validate(application, ApplicationChecks.All);

        var loanAmount = application.Price - application.DownPayment;
        return [.. programs.Select(program =>
        {
            var reasons = EligibilityRules.Check(program, application);
            var payment = reasons.IsEmpty ? Annuity.Calculate(loanAmount, program.AnnualRate, application.TermYears * 12) : null;
            return new Offer(program, loanAmount, payment, reasons);
        })];
    }

    /// <summary>A copy of the program with new terms; throws <see cref="ValidationException"/> for invalid ones.</summary>
    public static BankProgram WithTerms(this BankProgram program, TermsUpdate update)
    {
        var updated = program with
        {
            AnnualRate = update.AnnualRate ?? program.AnnualRate,
            MinDownPaymentPercent = update.MinDownPaymentPercent ?? program.MinDownPaymentPercent,
        };
        Validation.Validate(updated, ProgramChecks.All);
        return updated;
    }
}
