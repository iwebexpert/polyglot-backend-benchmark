// Screenshots for the README, taken from the running Docker stack (make screenshots):
// the shared frontend and the Scalar API reference. Headless Chromium has no address
// bar or window chrome, so nothing about the machine ends up in the images.
//
//   node tools/screenshots.mjs        (inside the toolbox container: make screenshots)
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

import { assertUp, backends, resetPrograms } from './backends.mjs';

const out = fileURLToPath(new URL('../docs/images/', import.meta.url));
const web = process.env.WEB_URL ?? 'http://web';
const docs = `${backends.go}/docs`;
mkdirSync(out, { recursive: true });

await assertUp('go', backends.go);
await resetPrograms(backends.go);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

  await page.goto(web);
  await page.locator('article.offer').nth(2).waitFor();
  await page.screenshot({ path: `${out}frontend.png`, fullPage: true });

  // The backend's 422 mapped onto the form: browser rules off, down payment equal to the price.
  await page.getByLabel(/Check cross-field rules/).uncheck();
  await page.getByLabel('Down payment, $').fill('500000');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await page.getByText('must be less than the property price').waitFor();
  await page.locator('section.panel').first().screenshot({ path: `${out}frontend-validation.png` });

  const docsPage = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  await docsPage.goto(docs);
  await docsPage.getByText('Calculate mortgage offers').first().waitFor({ timeout: 60_000 });
  await docsPage.getByText('Calculate mortgage offers').first().click();
  await docsPage.waitForTimeout(1500);
  await docsPage.screenshot({ path: `${out}scalar.png` });
  console.log('docs/images: frontend.png, frontend-validation.png, scalar.png');
} finally {
  await browser.close();
  await resetPrograms(backends.go);
}
