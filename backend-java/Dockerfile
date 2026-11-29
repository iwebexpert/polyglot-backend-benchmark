# Development and tests: the official Gradle image (Gradle 9.9.1, Temurin JDK 25.0.5, Ubuntu 24.04).
# The tag pins Gradle only; the digest also pins the JDK (the tag moved to JDK 25.0.5.1 later).
FROM gradle:9.9.1-jdk25-noble@sha256:f08dd054e21b26be04f62b10899dcd3e61990bf30e592a7927373aa873e40a90 AS dev
ENV GRADLE_USER_HOME=/home/gradle/.gradle \
    GRADLE_OPTS=-Dorg.gradle.welcome=never
WORKDIR /src

# Build the Spring Boot executable jar and the benchmark jar. The cache mount keeps
# Gradle's dependency cache between builds.
FROM gradle:9.9.1-jdk25-noble@sha256:f08dd054e21b26be04f62b10899dcd3e61990bf30e592a7927373aa873e40a90 AS build
WORKDIR /src
COPY settings.gradle.kts build.gradle.kts ./
COPY src/main src/main
COPY src/bench src/bench
RUN --mount=type=cache,target=/root/.gradle \
    gradle bootJar benchJar --no-daemon --quiet \
 && mkdir /out && cp build/libs/mortgagelab-0.1.0.jar /out/app.jar && cp build/libs/bench.jar /out/bench.jar

# In-process financial benchmark (benchmarks/README.md): same base image and JVM settings as production.
FROM eclipse-temurin:25.0.5_8-jre-noble AS bench
RUN useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /out/bench.jar bench.jar
USER app
ENTRYPOINT ["java", "-jar", "bench.jar"]

# Production: the executable jar on the Temurin JRE (Ubuntu 24.04, non-root user, native arm64/amd64).
FROM eclipse-temurin:25.0.5_8-jre-noble AS prod
RUN useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /out/app.jar app.jar
USER app
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "app.jar"]
