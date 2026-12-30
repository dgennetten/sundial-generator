#!/usr/bin/env node
/**
 * Headless-Chrome check of the live site, used by scripts/ci-deploy.mjs before and after a deploy.
 * Prints one JSON line: { title, rendered, pageErrors, badResponses }.
 *
 * Playwright isn't a project dependency; the deploy workflow installs it into a temporary folder
 * and passes its location in PLAYWRIGHT_MODULE.
 */
import { pathToFileURL } from 'node:url';

const site = (process.argv[2] || 'https://precisionsundial.com').replace(/\/+$/, '');
const modPath = process.env.PLAYWRIGHT_MODULE;
if (!modPath) { console.error('PLAYWRIGHT_MODULE is not set'); process.exit(2); }
const { chromium } = await import(pathToFileURL(modPath).href);

const origin = new URL(site).origin;
const browser = await chromium.launch();
const result = { title: '', rendered: false, pageErrors: [], badResponses: [] };
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => result.pageErrors.push(`page error: ${String(e.message).split('\n')[0].slice(0, 200)}`));
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.origin === origin && r.status() >= 400) result.badResponses.push(`HTTP ${r.status()} ${u.pathname}`);
  });
  await page.goto(`${site}/?smoke=${Date.now()}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 30000 })
    .then(() => { result.rendered = true; }, () => {});
  await page.waitForTimeout(3000); // let lazy chunks and API calls settle
  result.title = await page.title();
  if (process.env.SMOKE_SCREENSHOT) await page.screenshot({ path: process.env.SMOKE_SCREENSHOT });
} finally {
  await browser.close();
}
result.pageErrors = [...new Set(result.pageErrors)];
result.badResponses = [...new Set(result.badResponses)];
console.log(JSON.stringify(result));
