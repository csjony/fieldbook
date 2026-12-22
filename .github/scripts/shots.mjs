// Drives the built demo like a dispatcher and saves the README screenshots.
// Usage: node shots.mjs <base-url> <out-dir>
import { chromium } from 'playwright';

const [base, out] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(base);
await page.getByRole('button', { name: 'Sign in as the demo dispatcher' }).click({ timeout: 60_000 });
await page.getByRole('heading', { name: 'Ana Ortiz' }).waitFor();
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/board.png` });

await page.getByRole('button', { name: 'New job' }).click();
const dialog = page.getByRole('dialog', { name: 'New job' });
await dialog.getByLabel('What needs doing').fill('Emergency: boiler leaking');
await dialog.getByLabel('Start').fill('13:30');
await dialog.getByLabel('Technician').selectOption({ label: 'Ana Ortiz' });
await page.screenshot({ path: `${out}/new-job.png` });
await dialog.getByRole('button', { name: 'Book job' }).click();
await dialog.getByRole('alert').waitFor();
const clash = await dialog.getByRole('alert').textContent();
if (!clash?.includes('already has a job')) errors.push(`expected a double-booking error, got: ${clash}`);
await page.screenshot({ path: `${out}/double-booking.png` });
await dialog.getByRole('button', { name: 'Cancel' }).click();

await page.getByRole('link', { name: 'Search' }).click();
await page.getByLabel('Search').fill('radaitor');
await page.getByRole('button', { name: 'Search' }).click();
await page.locator('.results li').first().waitFor();
await page.screenshot({ path: `${out}/search.png` });

await browser.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
