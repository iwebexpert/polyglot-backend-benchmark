<?php

declare(strict_types=1);

namespace App\Api\Docs;

use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

/** The API reference (Scalar) and the OpenAPI document. */
#[AsController]
final readonly class DocsController
{
    public function __construct(private OpenApiDocument $openApi)
    {
    }

    #[Route('/docs', name: 'docs', methods: ['GET'])]
    public function docs(): Response
    {
        return new Response(self::DOCS_PAGE, headers: ['Content-Type' => 'text/html; charset=utf-8']);
    }

    #[Route('/openapi.json', name: 'openapi_json', methods: ['GET'])]
    public function json(): Response
    {
        return new Response($this->openApi->toJson(), headers: ['Content-Type' => 'application/json']);
    }

    #[Route('/openapi.yaml', name: 'openapi_yaml', methods: ['GET'])]
    public function yaml(): Response
    {
        return new Response($this->openApi->toYaml(), headers: ['Content-Type' => 'application/yaml']);
    }

    /** Scalar, pinned, without the AI agent, telemetry or the hosted-service toolbar, as in the other backends. */
    private const string DOCS_PAGE = <<<'HTML'
        <!doctype html>
        <html>
          <head>
            <title>Mortgage Lab API (PHP)</title>
            <meta charset='utf-8' />
            <meta name='viewport' content='width=device-width, initial-scale=1' />
          </head>
          <body>
            <div id='app'></div>
            <script src='https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.85.0'></script>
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

        HTML;
}
