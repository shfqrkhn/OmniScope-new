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

      // A single entrant cannot form a bracket.
      await page.fill('#bracket-entrants', 'Solo');
      await page.click('#btn-bracket-build');
      await page.waitForFunction(
        () => document.querySelector('#bracket-summary')?.textContent.includes('Bracket unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#bracket-matches').childElementCount), 0);

      // Four entrants seed into the standard two-round bracket.
      await page.fill('#bracket-entrants', 'A\nB\nC\nD');
      await page.click('#btn-bracket-build');
      await page.waitForFunction(
        () =>
          document.querySelector('#bracket-summary')?.textContent.includes('Bracket size 4 · 2 rounds · 4 entrants.'),
        null,
        { timeout: 5000 },
      );
      assert.match(await page.locator('[data-match-id="r1m1"]').innerText(), /r1m1: A vs D/);
      assert.match(await page.locator('[data-match-id="r2m1"]').innerText(), /r2m1: — vs —/);

      // Semifinal winners advance into the final.
      await page.locator('[data-match-id="r1m1"]').getByRole('button', { name: 'D', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('[data-match-id="r2m1"]')?.textContent.includes('r2m1: D vs —'),
        null,
        { timeout: 5000 },
      );
      await page.locator('[data-match-id="r1m2"]').getByRole('button', { name: 'C', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('[data-match-id="r2m1"]')?.textContent.includes('r2m1: D vs C'),
        null,
        { timeout: 5000 },
      );

      // Deciding the final crowns the champion.
      await page.locator('[data-match-id="r2m1"]').getByRole('button', { name: 'D', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#bracket-champion')?.textContent.includes('Champion: D.'),
        null,
        { timeout: 5000 },
      );

      // Rebuilding with invalid entrants clears matches and champion.
      await page.fill('#bracket-entrants', 'Solo');
      await page.click('#btn-bracket-build');
      await page.waitForFunction(
        () => document.querySelector('#bracket-summary')?.textContent.includes('Bracket unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#bracket-matches').childElementCount), 0);
      assert.equal(await page.evaluate(() => document.querySelector('#bracket-champion').textContent), '');
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'bracket panel invalid/build/advance/champion/clear flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('bracket-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
