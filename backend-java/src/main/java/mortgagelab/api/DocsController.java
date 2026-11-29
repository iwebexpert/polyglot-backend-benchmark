package mortgagelab.api;

import com.fasterxml.jackson.core.JsonProcessingException;
import io.swagger.v3.oas.annotations.Hidden;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Locale;
import org.springdoc.webmvc.api.OpenApiWebMvcResource;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** The API reference and the YAML form of the OpenAPI document (JSON: springdoc, /openapi.json). */
@Hidden
@RestController
public class DocsController {
  private final OpenApiWebMvcResource openApi;

  public DocsController(OpenApiWebMvcResource openApi) {
    this.openApi = openApi;
  }

  @GetMapping(value = "/docs", produces = MediaType.TEXT_HTML_VALUE)
  public String docs() {
    return DOCS_PAGE;
  }

  /** springdoc's own YAML endpoint answers with {@code application/vnd.oai.openapi}. */
  @GetMapping(value = "/openapi.yaml", produces = "application/yaml")
  public byte[] yaml(HttpServletRequest request, Locale locale) throws JsonProcessingException {
    return openApi.openapiYaml(request, request.getRequestURI(), locale);
  }

  /**
   * Scalar, loaded from a pinned CDN version, as in the other backends; no AI agent or telemetry.
   */
  private static final String DOCS_PAGE =
      """
      <!doctype html>
      <html>
        <head>
          <title>Mortgage Lab API (Java)</title>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
        </head>
        <body>
          <div id="app"></div>
          <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.85.0"></script>
          <script>
            Scalar.createApiReference('#app', {
              url: '/openapi.json',
              agent: { disabled: true },
              telemetry: false,
              showDeveloperTools: 'never',
            })
          </script>
        </body>
      </html>
      """;
}
