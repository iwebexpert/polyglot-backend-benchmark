# Production image: build with the SDK, run on the chiseled ASP.NET Core runtime
# (Ubuntu without a shell or package manager, non-root user, native arm64/amd64).
FROM mcr.microsoft.com/dotnet/sdk:10.0.404 AS build
WORKDIR /src
COPY Directory.Build.props ./
COPY src/MortgageLab.Domain/MortgageLab.Domain.csproj src/MortgageLab.Domain/
COPY src/MortgageLab.Api/MortgageLab.Api.csproj src/MortgageLab.Api/
COPY bench/MortgageLab.Bench/MortgageLab.Bench.csproj bench/MortgageLab.Bench/
RUN dotnet restore src/MortgageLab.Api && dotnet restore bench/MortgageLab.Bench
COPY src/ src/
COPY bench/ bench/
RUN dotnet publish src/MortgageLab.Api --no-restore -c Release -o /app \
 && dotnet publish bench/MortgageLab.Bench --no-restore -c Release -o /bench

# In-process financial benchmark (benchmarks/README.md): same base image as production.
FROM mcr.microsoft.com/dotnet/aspnet:10.0.15-noble-chiseled AS bench
WORKDIR /bench
COPY --from=build /bench ./
ENTRYPOINT ["dotnet", "MortgageLab.Bench.dll"]

FROM mcr.microsoft.com/dotnet/aspnet:10.0.15-noble-chiseled AS prod
WORKDIR /app
COPY --from=build /app ./
EXPOSE 8080
ENTRYPOINT ["dotnet", "MortgageLab.Api.dll"]
