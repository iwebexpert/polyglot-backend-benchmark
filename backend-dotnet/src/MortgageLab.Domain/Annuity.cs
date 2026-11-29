namespace MortgageLab.Domain;

/// <summary>
/// Annuity math with the rounding policy kept in one place:
/// <list type="bullet">
///   <item>money is rounded once, at the end, to <see cref="MoneyScale"/> digits, half away from zero;</item>
///   <item>non-terminating intermediate values (monthly rate, growth factor) keep 20 fractional digits;</item>
///   <item>no float or double anywhere: <c>System.Decimal</c> only.</item>
/// </list>
/// </summary>
public static class Annuity
{
    public const int MoneyScale = 2;
    private const int IntermediateScale = 20;
    private const MidpointRounding Commercial = MidpointRounding.AwayFromZero;
    private const int MaxMonths = Mortgage.MaxTermYears * 12;

    /// <summary>
    /// Fixed monthly payment A = P × r × (1+r)^n / ((1+r)^n − 1), where r = annual rate / 12 / 100,
    /// and A = P / n for a zero rate. Total is A × n: the last-payment adjustment of a real
    /// repayment schedule is out of scope.
    /// </summary>
    public static Payment Calculate(decimal principal, decimal annualRatePercent, int months)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(months, 1);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(months, MaxMonths);

        var r = Math.Round(annualRatePercent / 1200m, IntermediateScale, Commercial);
        var monthly = r == 0
            ? Math.Round(principal / months, MoneyScale, Commercial)
            : MonthlyPayment(principal, r, months);

        var total = monthly * months;
        return new Payment(monthly, total, total - principal);
    }

    private static decimal MonthlyPayment(decimal principal, decimal r, int months)
    {
        var growth = Math.Round(Pow(1 + r, months), IntermediateScale, Commercial);
        return Math.Round(principal * r * growth / (growth - 1), MoneyScale, Commercial);
    }

    // Exponentiation by squaring. Math.Pow works on double, so decimal needs its own.
    // decimal keeps 28–29 significant digits: each product is rounded there, an error
    // many orders of magnitude below one cent.
    private static decimal Pow(decimal x, int n)
    {
        var result = 1m;
        for (; n > 0; n >>= 1, x *= x)
        {
            if ((n & 1) == 1) result *= x;
            if (n == 1) break; // don't square past the last bit: x² could overflow for long terms
        }
        return result;
    }
}
