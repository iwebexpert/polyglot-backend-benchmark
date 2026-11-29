import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { apiReference } from '@scalar/nestjs-api-reference';

import { ProblemFilter, SchemaValidationPipe } from './api/problem.js';
import { AppModule } from './app.module.js';

/** Builds the application exactly as it runs, for main.ts and the e2e tests alike. */
export async function createApp(options: { logger?: false } = {}) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, options);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new SchemaValidationPipe());
  app.useGlobalFilters(new ProblemFilter());

  const document = createOpenApiDocument(app);
  SwaggerModule.setup('docs', app, document, {
    ui: false, // Scalar is mounted below instead of Swagger UI
    jsonDocumentUrl: 'openapi.json',
    yamlDocumentUrl: 'openapi.yaml',
  });
  app.use(
    '/docs',
    apiReference({
      content: document,
      // Pinned: by default the package loads the latest Scalar from the CDN.
      cdn: 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.85.0',
      // Keep the docs self-contained: no AI agent, telemetry or hosted-service toolbar.
      agent: { disabled: true },
      telemetry: false,
      showDeveloperTools: 'never',
    }),
  );

  return { app, document };
}

function createOpenApiDocument(app: NestExpressApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Mortgage Lab API (NestJS)')
    .setDescription('Experimental mortgage calculator. All bank programs are fictional.')
    .setVersion('0.1.0')
    .build();
  return SwaggerModule.createDocument(app, config);
}
