import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { getWorkspaceBinding, writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { privateOrigin } = await servers.start();
console.log(getWorkspaceBinding().artifactSha256);

try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const ctx = await browser.newContext();
      const outbound = [];
      await ctx.route('**/*', (route) => {
        const req = route.request();
        if (new URL(req.url()).origin === privateOrigin && req.method() === 'GET') return route.continue();
        outbound.push(req.method());
        return route.abort();
      });
      const page = await ctx.newPage();
      await page.goto(privateOrigin, { waitUntil: 'networkidle' });

      // Blank text is rejected without producing output.
      await page.fill('#convert-input', '   ');
      await page.selectOption('#convert-op', 'slug');
      await page.click('#btn-convert');
      await page.waitForFunction(
        () => document.querySelector('#convert-summary')?.textContent.includes('Conversion unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#convert-output'), '');

      // Valid slug conversion folds accents and collapses runs.
      await page.fill('#convert-input', 'Crème brûlée & Café!');
      await page.click('#btn-convert');
      await page.waitForFunction(
        () => document.querySelector('#convert-summary')?.textContent.includes('Done: slug.'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#convert-output'), 'creme-brulee-cafe');

      // A second operation over the same input converts independently.
      await page.selectOption('#convert-op', 'upper');
      await page.click('#btn-convert');
      await page.waitForFunction(
        () => document.querySelector('#convert-output')?.value === 'CRÈME BRÛLÉE & CAFÉ!',
        null,
        { timeout: 5000 },
      );

      // Line dedupe keeps first occurrences in order.
      await page.fill('#convert-input', 'b\na\nb\n');
      await page.selectOption('#convert-op', 'dedupe-lines');
      await page.click('#btn-convert');
      await page.waitForFunction(() => document.querySelector('#convert-output')?.value === 'b\na\n', null, {
        timeout: 5000,
      });

      // Re-converting blank text clears the previous output.
      await page.fill('#convert-input', '   ');
      await page.click('#btn-convert');
      await page.waitForFunction(
        () => document.querySelector('#convert-summary')?.textContent.includes('Conversion unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#convert-output'), '');
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'text-convert panel invalid/slug/upper/dedupe/clear flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('text-convert-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
