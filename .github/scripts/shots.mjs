// Drives the built demo like a dispatcher and saves the README screenshots.
// Usage: node shots.mjs <base-url> <out-dir>
import { chromium } from 'playwright';

const [base, out] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = async (name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${out}/${name}.png` });
};

await page.goto(base);
await page.getByRole('button', { name: 'Sign in as the demo dispatcher' }).click({ timeout: 60_000 });
await page.locator('.block', { hasText: 'No hot water' }).waitFor();
await shot('board');

// A job's drawer: who is free, history and notes.
await page.locator('.block', { hasText: 'No hot water' }).click();
const drawer = page.getByRole('dialog', { name: 'Job details' });
await drawer.getByText('Job booked').waitFor();
await drawer.getByLabel('Note').fill('Customer says the pilot light went out twice this week');
await drawer.getByRole('button', { name: 'Add', exact: true }).click();
await drawer.getByText('pilot light went out').waitFor();
await shot('drawer');
await drawer.getByRole('button', { name: 'Close' }).click();

// Booking: busy technicians can't be picked.
await page.getByRole('button', { name: /New job/ }).click();
const dialog = page.getByRole('dialog', { name: 'New job' });
await dialog.getByLabel('What needs doing').fill('Emergency: boiler leaking');
await dialog.getByLabel('Start').fill('13:30');
await dialog.getByText('Busy: Boiler pressure keeps dropping').waitFor();
await dialog.getByLabel('Urgent').check();
await shot('new-job');
await dialog.getByRole('button', { name: 'Cancel' }).click();

// The database still refuses a double booking: move a job onto another of the same technician's.
await page.locator('.block', { hasText: 'Boiler pressure keeps dropping' }).click();
await drawer.getByLabel('New start time').fill('10:00');
await drawer.getByRole('button', { name: 'Move', exact: true }).click();
const banner = page.locator('.banner[role="alert"]');
await banner.waitFor();
const clash = await banner.textContent();
if (!clash?.includes('already has a job')) errors.push(`expected a double-booking error, got: ${clash}`);
await shot('double-booking');
await drawer.getByRole('button', { name: 'Close' }).click();

await page.getByRole('link', { name: 'Customers' }).click();
await page.locator('.row', { hasText: 'Greenway Bakery' }).click();
await page.getByRole('heading', { name: 'Greenway Bakery' }).waitFor();
await shot('customers');

await page.getByRole('link', { name: 'Reports' }).click();
await page.getByRole('tab', { name: 'Last week' }).click();
await page.locator('.load').first().waitFor();
await shot('reports');

await page.getByRole('link', { name: 'Search' }).click();
await page.getByLabel('Search', { exact: true }).fill('radaitor');
await page.getByRole('button', { name: 'Search', exact: true }).click();
await page.locator('.results li').first().waitFor();
await shot('search');

await browser.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
