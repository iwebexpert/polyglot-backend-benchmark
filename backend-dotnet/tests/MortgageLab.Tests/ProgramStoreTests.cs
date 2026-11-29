using MortgageLab.Api;
using MortgageLab.Domain;

namespace MortgageLab.Tests;

public class ProgramStoreTests
{
    [Fact]
    public void Updates_terms()
    {
        var store = new ProgramStore();

        store.UpdateTerms("bank-b", new(AnnualRate: 7.25m));
        Assert.Equal(7.25m, store.List()[1].AnnualRate);

        Assert.Throws<ProgramNotFoundException>(() => store.UpdateTerms("missing", new(AnnualRate: 5m)));
        Assert.Throws<ValidationException>(() => store.UpdateTerms("bank-b", new(AnnualRate: 0m)));
        Assert.Equal(7.25m, store.List()[1].AnnualRate); // a rejected update changes nothing
    }

    [Fact]
    public void Handles_concurrent_reads_and_updates()
    {
        var store = new ProgramStore();

        Parallel.For(0, 1000, i =>
        {
            store.UpdateTerms("bank-c", new(AnnualRate: i % 20 + 1));
            _ = store.List();
        });

        Assert.InRange(store.List()[2].AnnualRate, 1m, 20m);
    }
}
