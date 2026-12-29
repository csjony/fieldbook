// Records the demo's first views (the schedule, customers, reports) once per common time zone, so a visitor's
// first screen shows at once while PostgreSQL starts in their browser. Usage: node record-demo.mjs <url> <out.json>
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const [url, out] = process.argv.slice(2);
const ZONES = ['America/Los_Angeles', 'America/Chicago', 'America/New_York', 'America/Sao_Paulo', 'Europe/London', 'Europe/Berlin', 'Europe/Athens',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland'];
const browser = await chromium.launch();
const zones = {};
for (const timezoneId of ZONES) {
  const ctx = await browser.newContext({ timezoneId, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${url}?record`);
  await page.locator('.lane').first().waitFor({ timeout: 60_000 });
  for (const name of ['Customers', 'Reports', 'Schedule']) {
    await page.getByRole('link', { name }).first().click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(600);
  }
  const rec = await page.evaluate(() => window.__fieldbookAnswers);
  const offset = await page.evaluate(() => String(new Date().getTimezoneOffset()));
  zones[offset] = rec;
  console.log(`${timezoneId} (${offset}): ${Object.keys(rec.answers).length} answers for ${rec.day}`);
  await ctx.close();
}
writeFileSync(out, JSON.stringify({ recorded_at: new Date().toISOString(), zones }));
await browser.close();
