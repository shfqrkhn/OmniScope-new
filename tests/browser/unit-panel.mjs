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

      // Blank quantity is rejected (never treated as zero) without output.
      await page.fill('#unit-value', '   ');
      await page.selectOption('#unit-from', 'm');
      await page.selectOption('#unit-to', 'cm');
      await page.click('#btn-unit-convert');
      await page.waitForFunction(
        () => document.querySelector('#unit-summary')?.textContent.includes('Conversion unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#unit-output'), '');

      // Non-numeric quantity is rejected without output.
      await page.fill('#unit-value', 'abc');
      await page.selectOption('#unit-from', 'm');
      await page.selectOption('#unit-to', 'cm');
      await page.click('#btn-unit-convert');
      await page.waitForFunction(
        () => document.querySelector('#unit-summary')?.textContent.includes('Conversion unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#unit-output'), '');

      // Affine temperature conversion is exact.
      await page.fill('#unit-value', '100');
      await page.selectOption('#unit-from', 'c');
      await page.selectOption('#unit-to', 'f');
      await page.click('#btn-unit-convert');
      await page.waitForFunction(
        () => document.querySelector('#unit-summary')?.textContent.includes('Converted: 100 c = 212 f.'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#unit-output'), '212');

      // Linear conversion over the same panel.
      await page.fill('#unit-value', '2.5');
      await page.selectOption('#unit-from', 'km');
      await page.selectOption('#unit-to', 'm');
      await page.click('#btn-unit-convert');
      await page.waitForFunction(() => document.querySelector('#unit-output')?.value === '2500', null, {
        timeout: 5000,
      });

      // Cross-category pairs are rejected and clear the output.
      await page.selectOption('#unit-to', 'kg');
      await page.click('#btn-unit-convert');
      await page.waitForFunction(
        () => document.querySelector('#unit-summary')?.textContent.includes('Conversion unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#unit-output'), '');

      // A valid conversion after errors still works.
      await page.fill('#unit-value', '16');
      await page.selectOption('#unit-from', 'oz');
      await page.selectOption('#unit-to', 'lb');
      await page.click('#btn-unit-convert');
      await page.waitForFunction(() => document.querySelector('#unit-output')?.value === '1', null, { timeout: 5000 });
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'unit panel invalid/temperature/linear/cross-category/recovery flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('unit-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
