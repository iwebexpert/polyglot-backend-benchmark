using System.Collections.Immutable;
using System.Text.Json;

namespace MortgageLab.Domain;

/// <summary>The kind of property being bought.</summary>
public enum PropertyType { NewBuilding, Secondary }

/// <summary>Why a program is unavailable. Clients branch on codes; messages are for people.</summary>
public enum ReasonCode { DownPaymentTooLow, PropertyTypeNotAllowed, FamilyProgramRequired }

/// <summary>What a borrower submits to get offers.</summary>
public sealed record Application(
    decimal Price,
    decimal DownPayment,
    int TermYears,
    PropertyType PropertyType,
    bool FamilyProgram); // the borrower meets the family mortgage program conditions

/// <summary>A bank mortgage program. Percent values are plain numbers: 6 means 6%.</summary>
public sealed record BankProgram(
    string Id,
    string Name,
    decimal AnnualRate,
    decimal MinDownPaymentPercent,
    ImmutableArray<PropertyType> PropertyTypes, // allowed property types; empty means any
    bool FamilyProgramOnly);

/// <summary>Program terms to change; null fields stay as they are.</summary>
public sealed record TermsUpdate(decimal? AnnualRate = null, decimal? MinDownPaymentPercent = null);

public sealed record Payment(
    decimal Monthly,      // fixed monthly payment
    decimal Total,        // Monthly × number of months
    decimal Overpayment); // Total − principal

public sealed record Reason(ReasonCode Code, string Message);

/// <summary>The outcome of matching an application against one program.</summary>
public sealed record Offer(
    BankProgram Program,
    decimal LoanAmount,
    Payment? Payment,                // null when the program is unavailable
    ImmutableArray<Reason> Reasons)  // empty when available
{
    public bool Available => Reasons.IsEmpty;
}

public static class Codes
{
    // The wire names ("new_building", "down_payment_too_low"): the API serializes
    // enums with the same snake_case policy, so messages and JSON always agree.
    extension(PropertyType type)
    {
        public string Code => JsonNamingPolicy.SnakeCaseLower.ConvertName(type.ToString());
    }
}
