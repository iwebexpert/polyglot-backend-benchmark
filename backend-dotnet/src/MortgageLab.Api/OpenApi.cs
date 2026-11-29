using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace MortgageLab.Api;

/// <summary>Adjusts the OpenAPI document generated from the C# types.</summary>
public static class OpenApi
{
    public static void Configure(OpenApiOptions options)
    {
        // OfferDto → "Offer": component names match the other backends; the suffix
        // only avoids clashes with the domain types in C#.
        options.CreateSchemaReferenceId = type =>
        {
            var id = OpenApiOptions.CreateDefaultSchemaReferenceId(type);
            return id?.EndsWith("Dto") == true ? id[..^3] : id;
        };

        options.AddSchemaTransformer((schema, context, _) =>
        {
            var type = context.JsonTypeInfo.Type;
            if (type == typeof(MoneyInput)) DescribeDecimalString<MoneyInput>(schema);
            else if (type == typeof(Money)) DescribeDecimalString<Money>(schema);
            else if (type == typeof(Percent)) DescribeDecimalString<Percent>(schema);
            // IValidatableObject is code; this documents the same rule.
            else if (type == typeof(UpdateProgramRequest)) schema.MinProperties = 1;
            return Task.CompletedTask;
        });

        options.AddDocumentTransformer((document, _, _) =>
        {
            document.Info = new()
            {
                Title = "Mortgage Lab API (.NET)",
                Version = "0.1.0",
                Description = "Experimental mortgage calculator. All bank programs are fictional.",
            };
            document.Servers = []; // relative URLs, as in the other backends
            foreach (var component in (document.Components?.Schemas ?? new Dictionary<string, IOpenApiSchema>()).Values)
                foreach (var property in component.Properties?.Values ?? [])
                    if (property is OpenApiSchema schema) RemoveNull(schema);
            return Task.CompletedTask;
        });
    }

    // A decimal string on the wire: the schema comes from the type's own definition.
    private static void DescribeDecimalString<T>(OpenApiSchema schema) where T : struct, IDecimalString<T>
    {
        schema.Type = JsonSchemaType.String;
        schema.Pattern = T.Pattern;
        schema.Description = T.Description;
        schema.Examples = [JsonValue.Create(T.Example)];
        schema.Properties?.Clear();
        schema.Required?.Clear();
    }

    // The API never sends or accepts null: a nullable C# member means "optional"
    // (it is left out of the JSON), so `T | null` would only mislead clients.
    private static void RemoveNull(OpenApiSchema schema)
    {
        if (schema.Type is { } type) schema.Type = type & ~JsonSchemaType.Null;
        if (schema.OneOf is { Count: 2 } oneOf && oneOf.SingleOrDefault(s => s.Type == JsonSchemaType.Null) is { } nullCase)
        {
            schema.AllOf = [oneOf.Single(s => s != nullCase)];
            schema.OneOf = null;
        }
    }
}
