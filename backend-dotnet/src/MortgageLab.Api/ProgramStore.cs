using System.Collections.Immutable;
using MortgageLab.Domain;

namespace MortgageLab.Api;

public sealed class ProgramNotFoundException() : Exception("program not found");

/// <summary>
/// In-memory program store, safe for concurrent requests. Programs are immutable records, so readers
/// share them without copying.
/// </summary>
public sealed class ProgramStore
{
    private readonly Lock _lock = new();
    private ImmutableArray<BankProgram> _programs = Mortgage.DefaultPrograms;

    public ImmutableArray<BankProgram> List()
    {
        lock (_lock) return _programs;
    }

    /// <summary>Reads, validates and writes under one lock, so concurrent updates are never lost.</summary>
    public BankProgram UpdateTerms(string id, TermsUpdate update)
    {
        lock (_lock)
        {
            var program = _programs.FirstOrDefault(p => p.Id == id) ?? throw new ProgramNotFoundException();
            var updated = program.WithTerms(update);
            _programs = _programs.Replace(program, updated);
            return updated;
        }
    }
}
