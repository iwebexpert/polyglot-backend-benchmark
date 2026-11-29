// The Mortgage Lab API on Spring Boot (Spring MVC) and Kotlin.
//
//   gradle bootRun                               start the server (docs at /docs)
//   gradle bootRun --args="openapi openapi.json"  write the OpenAPI document to a file and exit
package mortgagelab

import org.springframework.boot.SpringApplication
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.boot.web.server.context.WebServerApplicationContext
import org.springframework.context.annotation.Bean
import tools.jackson.databind.JacksonModule
import tools.jackson.module.kotlin.KotlinModule
import java.net.URI
import java.nio.file.Files
import java.nio.file.Path
import kotlin.system.exitProcess

@SpringBootApplication
class MortgageLabApplication {
    // Registered here rather than discovered (spring.jackson.find-and-add-modules: false):
    // Spring Boot discovers modules with its own class loader, which DevTools never reloads,
    // and the module then fails on value classes after the first hot restart.
    @Bean
    fun kotlinModule(): JacksonModule = KotlinModule.Builder().build()
}

fun main(args: Array<String>) {
    if (args.firstOrNull() == "openapi") writeOpenApi(Path.of(args.getOrElse(1) { "openapi.json" })) else runApplication<MortgageLabApplication>(*args)
}

/** Starts the application on a free port, writes its OpenAPI document and exits. */
private fun writeOpenApi(file: Path) {
    System.setProperty("spring.devtools.restart.enabled", "false")
    val context = runApplication<MortgageLabApplication>("--server.port=0", "--spring.main.banner-mode=off")
    val port = (context as WebServerApplicationContext).webServer!!.port
    Files.writeString(file, URI("http://localhost:$port/openapi.json").toURL().readText())
    exitProcess(SpringApplication.exit(context))
}
