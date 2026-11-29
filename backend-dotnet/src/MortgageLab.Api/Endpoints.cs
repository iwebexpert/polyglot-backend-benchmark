using System.ComponentModel.DataAnnotations;
using MortgageLab.Domain;

namespace MortgageLab.Api;

public static class Endpoints
{
    private const int ProgramIdMaxLength = 64;

    public static void MapMortgageApi(this IEndpointRouteBuilder app)
    {
        var programs = app.MapGroup("/api/programs").WithTags("Programs");

        programs.MapGet("/", ListPrograms)
            .WithName("list-programs")
            .WithSummary("List bank programs")
            .WithDescription("Returns all bank programs with their current terms and eligibility conditions.");

        programs.MapPatch("/{id}", UpdateProgram)
            .WithName("update-program")
            .WithSummary("Update program terms")
            .WithDescription(
                "Changes the interest rate and/or the minimum down payment. " +
                "Fields that are not sent stay unchanged. New terms apply to subsequent calculations.")
            .Produces<ErrorModel>(StatusCodes.Status404NotFound, ErrorModel.ContentType)
            .Produces<ErrorModel>(StatusCodes.Status422UnprocessableEntity, ErrorModel.ContentType);

        app.MapPost("/api/calculate", Calculate)
            .WithTags("Calculator")
            .WithName("calculate-offers")
            .WithSummary("Calculate mortgage offers")
            .WithDescription(
                "Calculates an offer for every program.\n\n" +
                "Invalid input is rejected with **422** in one error format, in two stages:\n" +
                "1. **Structure** (the C# request type): required fields, JSON types, string patterns, " +
                "`termYears` range, `propertyType` values, unknown fields.\n" +
                "2. **Business rules** (domain code): `price > 0`, `downPayment < price`.\n\n" +
                "An unavailable program is **not** an error: its offer has `available: false`, " +
                "no `payment` and a list of `reasons`.")
            .Produces<ErrorModel>(StatusCodes.Status422UnprocessableEntity, ErrorModel.ContentType);
    }

    public static ProgramList ListPrograms(ProgramStore store) =>
        new() { Programs = [.. store.List().Select(p => p.ToDto())] };

    public static CalculateResponse Calculate(CalculateRequest request, ProgramStore store) =>
        new() { Offers = [.. Mortgage.Calculate(request.ToDomain(), store.List()).Select(o => o.ToDto())] };

    /// <param name="id" example="bank-a">Program ID.</param>
    /// <param name="request">New terms.</param>
    /// <param name="store">Program store.</param>
    public static ProgramDto UpdateProgram(
        [MaxLength(ProgramIdMaxLength)] string id,
        UpdateProgramRequest request,
        ProgramStore store)
    {
        if (id.Length > ProgramIdMaxLength)
            throw new RequestValidationException([new("path.id", $"expected length <= {ProgramIdMaxLength}", id)]);
        return store.UpdateTerms(id, request.ToDomain()).ToDto();
    }
}
