// Browser E2E scenario of the shared frontend against each backend.
//
//   node e2e.mjs [go nest dotnet kotlin rust java php python]    (the backends must be running)
//   SCREENSHOTS=/some/dir node e2e.mjs dotnet
//   node e2e.mjs --json result.json
//
// For each backend the script starts the frontend dev server with API_URL
// pointing at it, drives the page in headless Chromium and resets the
// programs afterwards, so the scenario can run again.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

import { assertUp, backends, resetPrograms } from './backends.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const jsonIndex = args.indexOf('--json');
const jsonFile = jsonIndex >= 0 ? args.splice(jsonIndex, 2)[1] : undefined;
const names = args.length ? args : Object.keys(backends);
const results = {};
let failed = false;

for (const [index, name] of names.entries()) {
  const api = backends[name];
  await assertUp(name, api);
  await resetPrograms(api);

  const port = 5190 + index;
  // An explicit IPv4 address: "localhost" may resolve to ::1 for Vite and to 127.0.0.1 for the browser.
  const vite = spawn('npm', ['run', 'dev', '-w', 'frontend', '--', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    env: { ...process.env, API_URL: api },
    stdio: 'ignore',
    detached: true,
  });
  try {
    await waitFor(`http://127.0.0.1:${port}/`);
    console.log(`\n${name} (${api})`);
    failed = !(await scenario(`http://127.0.0.1:${port}/`, name)) || failed;
  } finally {
    process.kill(-vite.pid);
    await resetPrograms(api);
  }
}
if (jsonFile) writeFileSync(jsonFile, `${JSON.stringify(results, null, 2)}\n`);
process.exitCode = failed ? 1 : 0;

async function waitFor(url) {
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${url} did not start`);
}

async function scenario(url, name) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 1150 } });
  const consoleErrors = [];
  // Chrome logs every non-2xx response; the scenario triggers two 422s on purpose.
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 422') && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  let ok = true;
  const steps = (results[name] = []);
  const step = (title, passed) => {
    console.log(`  ${passed ? 'PASS' : 'FAIL'}  ${title}`);
    steps.push({ title: title.trim(), passed });
    ok &&= passed;
  };
  const offer = (bank) => page.locator('article.offer', { hasText: bank });
  const field = (label) => page.locator('label.field', { hasText: label });
  const shot = async (file) => process.env.SCREENSHOTS && page.screenshot({ path: `${process.env.SCREENSHOTS}/${name}-${file}`, fullPage: true });

  try {
    await page.goto(url);
    await page.locator('article.offer').nth(2).waitFor();
    step('initial calculation shows 3 offers', (await page.locator('article.offer').count()) === 3);
    step('Bank A monthly $2,398.20', (await offer('Bank A').innerText()).includes('$2,398.20'));
    step('Bank B unavailable with a readable reason', (await offer('Bank B').innerText()).includes('Down payment too low'));
    await shot('1-initial.png');

    // Client-side cross-field rule (hand-written in the frontend).
    await page.getByLabel('Down payment, $').fill('500,000');
    await page.getByRole('button', { name: 'Calculate' }).click();
    step('client rule: down payment < price', (await field('Down payment').innerText()).includes('Down payment must be less than the price'));

    // Generated Zod rule (from the Go contract).
    await page.getByLabel(/Term, years/).fill('31');
    await page.getByRole('button', { name: 'Calculate' }).click();
    step('generated rule: termYears <= 30', /30/.test((await field('Term').innerText()).split('\n').pop()));
    await page.getByLabel(/Term, years/).fill('30');

    // The same business rule, enforced only by the backend → 422 mapped onto the field.
    await page.getByLabel(/Check cross-field rules/).uncheck();
    await page.getByRole('button', { name: 'Calculate' }).click();
    await page.getByText('must be less than the property price').waitFor();
    step('server 422 mapped to the downPayment field', (await field('Down payment').innerText()).includes('must be less than the property price'));
    step('offers show the failure state', await page.getByText('No calculation').isVisible());
    await shot('2-server-error.png');

    await page.getByLabel(/Check cross-field rules/).check();
    await page.getByLabel('Down payment, $').fill('100000');
    await page.getByRole('button', { name: 'Calculate' }).click();
    await offer('Bank A').getByText('Available', { exact: true }).waitFor();

    // PATCH Bank B → query invalidation → Bank B becomes available.
    await page.getByLabel('Bank B: Rate, %').fill('5.5');
    await page.getByLabel('Bank B: Min. down payment, %').fill('20');
    await page.locator('form.program', { hasText: 'Bank B' }).getByRole('button', { name: 'Save' }).click();
    await offer('Bank B').getByText('Available', { exact: true }).waitFor();
    step('PATCH saved, canonical value shown', (await page.getByLabel('Bank B: Rate, %').inputValue()) === '5.50');
    step('offers refetched: Bank B available at 5.5% ($2,271.16)', /5\.5%[\s\S]*\$2,271\.16/.test(await offer('Bank B').innerText()));

    // A business rule that only the backend knows: the rate must be > 0.
    await page.getByLabel('Bank A: Rate, %').fill('0');
    await page.locator('form.program', { hasText: 'Bank A' }).getByRole('button', { name: 'Save' }).click();
    await page.getByText('must be greater than 0 and less than 100').waitFor();
    step('PATCH 422 shown under the Bank A rate', true);
    await shot('3-programs.png');
  } catch (error) {
    step(`scenario finished (${error.message.split('\n')[0]})`, false);
  } finally {
    step(`no console errors ${consoleErrors.length ? JSON.stringify(consoleErrors) : ''}`, consoleErrors.length === 0);
    await browser.close();
  }
  return ok;
}
