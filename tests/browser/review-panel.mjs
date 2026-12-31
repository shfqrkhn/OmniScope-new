import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { getWorkspaceBinding, writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { privateOrigin } = await servers.start();
console.log(getWorkspaceBinding().artifactSha256);

// Fixture clock is 2030-01-01T12:00:00Z: r1/r2 are due then, r3 is not.
const ITEMS = JSON.stringify([
  { id: 'r1', state: { intervalDays: 1, reps: 1 }, last: '2029-12-31T12:00:00Z' },
  { id: 'r2', state: { intervalDays: 1, reps: 1 }, last: '2029-12-31T12:00:00Z' },
  { id: 'r3', state: { intervalDays: 5, reps: 2 }, last: '2029-12-31T12:00:00Z' },
]);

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

      // Malformed items JSON is rejected without listing anything.
      await page.fill('#review-items', '{oops');
      await page.click('#btn-review-due');
      await page.waitForFunction(
        () => document.querySelector('#review-summary')?.textContent.includes('Review unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#review-list').childElementCount), 0);

      // Due items at the fixture clock; grading reschedules each item.
      await page.fill('#review-items', ITEMS);
      await page.click('#btn-review-due');
      await page.waitForFunction(
        () => document.querySelector('#review-summary')?.textContent.includes('Due items: 2'),
        null,
        { timeout: 5000 },
      );
      const dueText = await page.innerText('#review-list');
      assert.match(dueText, /r1: due 2030-01-01T12:00:00Z/);
      assert.match(dueText, /r2: due 2030-01-01T12:00:00Z/);
      assert.doesNotMatch(dueText, /r3:/);

      const r1Row = page.locator('#review-list li', { hasText: 'r1:' });
      await r1Row.getByRole('button', { name: 'Good', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#review-list li')?.textContent.includes('r1: next due 2030-01-03T12:00:00Z'),
        null,
        { timeout: 5000 },
      );

      const r2Row = page.locator('#review-list li', { hasText: 'r2:' });
      await r2Row.getByRole('button', { name: 'Again', exact: true }).click();
      await page.waitForFunction(
        () =>
          document.querySelectorAll('#review-list li')[1]?.textContent.includes('r2: next due 2030-01-01T12:00:00Z'),
        null,
        { timeout: 5000 },
      );
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'review panel invalid/due/graded flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('review-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
