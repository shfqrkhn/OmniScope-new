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

      // No board exists before the first puzzle is dealt.
      assert.equal(await page.evaluate(() => document.querySelector('#lights-board').childElementCount), 0);
      assert.equal(await page.evaluate(() => document.querySelector('#lights-summary').textContent), '');

      // Seed-100 puzzle: 3x3 board with exactly five lit cells.
      await page.click('#btn-lights-new');
      await page.waitForFunction(
        () => document.querySelector('#lights-summary')?.textContent.includes('Moves: 0.'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.locator('#lights-board button').count(), 9);
      assert.equal(
        await page.evaluate(
          () => [...document.querySelectorAll('#lights-board button')].filter((b) => b.textContent === 'On').length,
        ),
        5,
      );

      // Cells are labelled by row/column for assistive technology.
      assert.equal(
        await page.locator('#lights-board button').first().getAttribute('aria-label'),
        'Row 1, column 1, Off',
      );
      assert.equal(await page.locator('#lights-board button').nth(4).getAttribute('aria-label'), 'Row 2, column 2, On');
      assert.equal(await page.getAttribute('#lights-board', 'aria-label'), 'Lights Out board');

      // Keyboard press on a cell keeps focus on that cell after re-render.
      await page.locator('#lights-board button').first().focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => document.querySelector('#lights-summary')?.textContent.includes('Moves: 1.'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.cell), '0');

      // The remaining generating presses solve the board.
      for (const cell of [1, 6, 8]) {
        await page.locator('#lights-board button').nth(cell).click();
      }
      await page.waitForFunction(
        () => document.querySelector('#lights-summary')?.textContent.includes('Solved in 4 presses.'),
        null,
        { timeout: 5000 },
      );

      // Play continues after solving; the move counter keeps counting.
      await page.locator('#lights-board button').nth(0).click();
      await page.waitForFunction(
        () => document.querySelector('#lights-summary')?.textContent.includes('Moves: 5.'),
        null,
        { timeout: 5000 },
      );

      // A fresh puzzle resets the counter and deals a full board.
      await page.click('#btn-lights-new');
      await page.waitForFunction(
        () => document.querySelector('#lights-summary')?.textContent.includes('Moves: 0.'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.locator('#lights-board button').count(), 9);
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'lights panel deal/solve/continue/renew flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('lights-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
