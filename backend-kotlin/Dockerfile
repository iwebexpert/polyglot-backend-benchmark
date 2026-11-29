# Production image: build the Spring Boot jar with Gradle, run it on the Temurin JRE
# (Ubuntu 24.04, non-root user, native arm64/amd64).
FROM gradle:9.9.1-jdk25-noble@sha256:f08dd054e21b26be04f62b10899dcd3e61990bf30e592a7927373aa873e40a90 AS build
WORKDIR /src
COPY settings.gradle.kts build.gradle.kts ./
RUN gradle dependencies --quiet > /dev/null # cache dependencies in their own layer
COPY src/main src/main
COPY src/bench src/bench
RUN gradle bootJar benchJar --quiet

# In-process financial benchmark (benchmarks/README.md): same base image as production.
FROM eclipse-temurin:25.0.5_8-jre-noble AS bench
RUN useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /src/build/libs/bench.jar bench.jar
USER app
ENTRYPOINT ["java", "-jar", "bench.jar"]

FROM eclipse-temurin:25.0.5_8-jre-noble AS prod
RUN useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /src/build/libs/mortgagelab-0.1.0.jar app.jar
USER app
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
