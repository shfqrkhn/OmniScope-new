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

      // Malformed series (blank value) is rejected without a chart.
      await page.fill('#chart-input', 'Jan,\nFeb,20');
      await page.click('#btn-chart');
      await page.waitForFunction(
        () => document.querySelector('#chart-summary')?.textContent.includes('Chart unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#chart-output').childElementCount), 0);

      // Valid ascending series: exact summary and scaled polyline endpoints.
      await page.fill('#chart-input', 'Jan,10\nFeb,20\nMar,30\nApr,40');
      await page.click('#btn-chart');
      await page.waitForFunction(
        () =>
          document
            .querySelector('#chart-summary')
            ?.textContent.includes('Points: 4 · Min Jan 10 · Max Apr 40 · Average 25.'),
        null,
        { timeout: 5000 },
      );
      const ascending = await page.getAttribute('#chart-output polyline', 'points');
      assert.ok(ascending.startsWith('24,216'), `ascending starts at min corner: ${ascending}`);
      assert.ok(ascending.endsWith('576,24'), `ascending ends at max corner: ${ascending}`);

      // Descending series inverts both endpoints (y-axis direction pinned).
      await page.fill('#chart-input', 'Jan,40\nFeb,30\nMar,20\nApr,10');
      await page.click('#btn-chart');
      await page.waitForFunction(
        () => document.querySelector('#chart-output polyline')?.getAttribute('points')?.startsWith('24,24'),
        null,
        { timeout: 5000 },
      );
      const descending = await page.getAttribute('#chart-output polyline', 'points');
      assert.ok(descending.endsWith('576,216'), `descending ends at min corner: ${descending}`);

      // Re-charting invalid text clears the previous chart.
      await page.fill('#chart-input', 'Jan,10');
      await page.click('#btn-chart');
      await page.waitForFunction(
        () => document.querySelector('#chart-summary')?.textContent.includes('Chart unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#chart-output').childElementCount), 0);
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'chart panel invalid/summary/scaling/clear flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('chart-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
