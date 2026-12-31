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

      // Non-canonical base64 is rejected without output.
      await page.fill('#codec-input', 'QR==');
      await page.selectOption('#codec-op', 'base64-decode');
      await page.click('#btn-codec');
      await page.waitForFunction(
        () => document.querySelector('#codec-summary')?.textContent.includes('Codec unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#codec-output'), '');

      // Base64 encode of UTF-8 text, then decode back.
      await page.fill('#codec-input', 'héllo');
      await page.selectOption('#codec-op', 'base64-encode');
      await page.click('#btn-codec');
      await page.waitForFunction(() => document.querySelector('#codec-output')?.value === 'aMOpbGxv', null, {
        timeout: 5000,
      });
      await page.fill('#codec-input', 'aMOpbGxv');
      await page.selectOption('#codec-op', 'base64-decode');
      await page.click('#btn-codec');
      await page.waitForFunction(() => document.querySelector('#codec-output')?.value === 'héllo', null, {
        timeout: 5000,
      });

      // Hex encode, then ROT13, over the same panel.
      await page.fill('#codec-input', 'hé');
      await page.selectOption('#codec-op', 'hex-encode');
      await page.click('#btn-codec');
      await page.waitForFunction(() => document.querySelector('#codec-output')?.value === '68c3a9', null, {
        timeout: 5000,
      });
      await page.fill('#codec-input', 'Hello');
      await page.selectOption('#codec-op', 'rot13');
      await page.click('#btn-codec');
      await page.waitForFunction(() => document.querySelector('#codec-output')?.value === 'Uryyb', null, {
        timeout: 5000,
      });

      // Re-transforming invalid text clears the previous output.
      await page.fill('#codec-input', 'zz');
      await page.selectOption('#codec-op', 'hex-decode');
      await page.click('#btn-codec');
      await page.waitForFunction(
        () => document.querySelector('#codec-summary')?.textContent.includes('Codec unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.inputValue('#codec-output'), '');
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'codec panel invalid/base64/hex/rot13/clear flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('codec-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
