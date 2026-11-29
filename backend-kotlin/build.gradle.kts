import org.springframework.boot.gradle.plugin.SpringBootPlugin

plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.spring") version "2.4.21" // opens Spring-annotated classes for proxies
    id("org.springframework.boot") version "4.1.2"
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
    implementation("tools.jackson.module:jackson-module-kotlin")
    implementation("org.jetbrains.kotlin:kotlin-reflect")
    // springdoc reads classes through swagger-core, which still uses Jackson 2: without
    // its Kotlin module, properties of value-class type get mangled JVM names.
    implementation("com.fasterxml.jackson.module:jackson-module-kotlin")
    implementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.2.0")
    developmentOnly(platform(SpringBootPlugin.BOM_COORDINATES)) // bootJar resolves this configuration on its own
    developmentOnly("org.springframework.boot:spring-boot-devtools")

    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
    testImplementation("org.jetbrains.kotlin:kotlin-test-junit5")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

kotlin {
    compilerOptions {
        freeCompilerArgs.add("-Xjsr305=strict") // Spring's nullability annotations are part of the type system
        allWarningsAsErrors = true
    }
}

tasks.test {
    useJUnitPlatform()
}

// In-process benchmark of the domain (benchmarks/README.md): plain Kotlin, no Spring.
val bench = sourceSets.create("bench") {
    compileClasspath += sourceSets.main.get().output
    runtimeClasspath += sourceSets.main.get().output
}

tasks.register<Jar>("benchJar") {
    description = "Assembles bench.jar: the benchmark, the domain classes and the Kotlin standard library."
    archiveFileName = "bench.jar"
    manifest { attributes["Main-Class"] = "mortgagelab.bench.BenchKt" }
    from(bench.output)
    from(sourceSets.main.get().output) { include("mortgagelab/domain/**") }
    from(configurations.named(bench.runtimeClasspathConfigurationName).map { cp -> cp.filter { it.name.endsWith(".jar") }.map(::zipTree) })
    duplicatesStrategy = DuplicatesStrategy.EXCLUDE
    exclude("META-INF/*.SF", "META-INF/*.DSA", "META-INF/*.RSA", "**/module-info.class")
}
