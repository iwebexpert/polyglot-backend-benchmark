// The Mortgage Lab API on NestJS.
//
//   node dist/main.js            start the server (docs at /docs)
//   node dist/main.js openapi    print the OpenAPI document as JSON and exit
import { Logger } from '@nestjs/common';

import { createApp } from './app.js';

const printSpec = process.argv[2] === 'openapi';
const { app, document } = await createApp(printSpec ? { logger: false } : {});

if (printSpec) {
  process.stdout.write(`${JSON.stringify(document, null, 2)}\n`);
  await app.close();
} else {
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? 'localhost'; // 0.0.0.0 in the container
  await app.listen(port, host);
  new Logger('Main').log(`API docs: http://${host}:${port}/docs`);
}
