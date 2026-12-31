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

      // Duplicate options are rejected without starting a session.
      await page.fill('#rank-options', 'Alpha\nAlpha');
      await page.click('#btn-rank-start');
      await page.waitForFunction(
        () => document.querySelector('#rank-summary')?.textContent.includes('Ranking unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#rank-results').childElementCount), 0);

      // Decisive pairwise flow: Alpha beats Beta, Alpha beats Gamma, Beta beats Gamma.
      await page.fill('#rank-options', 'Alpha\nBeta\nGamma');
      await page.click('#btn-rank-start');
      await page.waitForFunction(() => document.querySelector('#rank-pair')?.textContent === 'Alpha vs Beta', null, {
        timeout: 5000,
      });
      await page.click('#btn-rank-a');
      await page.waitForFunction(() => document.querySelector('#rank-pair')?.textContent === 'Alpha vs Gamma', null, {
        timeout: 5000,
      });
      await page.click('#btn-rank-a');
      await page.waitForFunction(() => document.querySelector('#rank-pair')?.textContent === 'Beta vs Gamma', null, {
        timeout: 5000,
      });
      await page.click('#btn-rank-a');
      await page.waitForFunction(
        () => document.querySelector('#rank-summary')?.textContent.includes('Ranking complete'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.innerText('#btn-rank-a'), 'Choose first');
      assert.equal(await page.innerText('#btn-rank-b'), 'Choose second');
      assert.equal(await page.evaluate(() => document.querySelector('#rank-results').tagName), 'UL');
      const resultsText = await page.innerText('#rank-results');
      assert.match(resultsText, /1\. Alpha \(2 wins\)/);
      assert.match(resultsText, /2\. Beta \(1 win\)/);
      assert.match(resultsText, /3\. Gamma \(0 wins\)/);
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'ranking panel invalid/decisive-flow passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('ranking-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
