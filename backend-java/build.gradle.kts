import org.springframework.boot.gradle.plugin.SpringBootPlugin

plugins {
    java
    id("org.springframework.boot") version "4.1.2"
    id("com.diffplug.spotless") version "8.11.0" // formatting check (google-java-format)
}

group = "mortgagelab"
version = "0.1.0"

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(25)
    }
}

repositories {
    mavenCentral()
}

dependencies {
    // Spring Boot's BOM as a plain Gradle platform: no dependency-management plugin.
    implementation(platform(SpringBootPlugin.BOM_COORDINATES))
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    implementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.2.0")
    implementation("org.jspecify:jspecify") // nullness annotations, as in Spring itself
    developmentOnly(platform(SpringBootPlugin.BOM_COORDINATES)) // bootJar resolves this configuration on its own
    developmentOnly("org.springframework.boot:spring-boot-devtools")

    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.withType<JavaCompile>().configureEach {
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Werror")) // every javac warning is an error
}

spotless {
    java {
        googleJavaFormat("2.0.0")
    }
}

tasks.test {
    useJUnitPlatform()
    dependsOn(tasks.spotlessCheck) // `gradle test` is the whole gate: compiler warnings, formatting, tests
}

// In-process benchmark of the domain (benchmarks/README.md): plain Java, no Spring.
val bench = sourceSets.create("bench") {
    compileClasspath += sourceSets.main.get().output
    runtimeClasspath += sourceSets.main.get().output
}

dependencies {
    // The domain's nullness annotations, for compiling against it; not needed at run time.
    add(bench.compileOnlyConfigurationName, platform(SpringBootPlugin.BOM_COORDINATES))
    add(bench.compileOnlyConfigurationName, "org.jspecify:jspecify")
}

tasks.register<Jar>("benchJar") {
    description = "Assembles bench.jar: the benchmark and the domain classes, nothing else."
    archiveFileName = "bench.jar"
    manifest { attributes["Main-Class"] = "mortgagelab.bench.Bench" }
    from(bench.output)
    from(sourceSets.main.get().output) { include("mortgagelab/domain/**") }
}
