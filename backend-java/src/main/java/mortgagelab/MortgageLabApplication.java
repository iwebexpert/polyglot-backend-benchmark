// The Mortgage Lab API on Spring Boot (Spring MVC) and Java.
//
//   gradle bootRun                               start the server (docs at /docs)
//   gradle bootRun --args="openapi openapi.json"  write the OpenAPI document to a file and exit
package mortgagelab;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.web.server.context.WebServerApplicationContext;

@SpringBootApplication
public class MortgageLabApplication {
  public static void main(String[] args) throws IOException {
    if (args.length > 0 && args[0].equals("openapi")) {
      writeOpenApi(Path.of(args.length > 1 ? args[1] : "openapi.json"));
    } else {
      SpringApplication.run(MortgageLabApplication.class, args);
    }
  }

  /** Starts the application on a free port, writes its OpenAPI document and exits. */
  private static void writeOpenApi(Path file) throws IOException {
    System.setProperty("spring.devtools.restart.enabled", "false");
    var context =
        SpringApplication.run(
            MortgageLabApplication.class, "--server.port=0", "--spring.main.banner-mode=off");
    var port = ((WebServerApplicationContext) context).getWebServer().getPort();
    try (var in = URI.create("http://localhost:" + port + "/openapi.json").toURL().openStream()) {
      Files.writeString(file, new String(in.readAllBytes(), StandardCharsets.UTF_8));
    }
    System.exit(SpringApplication.exit(context));
  }
}
