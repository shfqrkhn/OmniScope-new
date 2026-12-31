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

      // No game exists before the first deal.
      assert.equal(await page.evaluate(() => document.querySelector('#code-feedback').childElementCount), 0);
      assert.equal(await page.evaluate(() => document.querySelector('#code-summary').textContent), '');

      const setGuess = async (values) => {
        for (let i = 0; i < values.length; i++) {
          await page.selectOption(`#code-guess-${i}`, String(values[i]));
        }
      };

      // Seed-100 game: sequential guesses score exactly as pinned.
      await page.click('#btn-code-new');
      await page.waitForFunction(
        () => document.querySelector('#code-summary')?.textContent.includes('guess the 4-peg code in 12 guesses.'),
        null,
        { timeout: 5000 },
      );
      await setGuess([0, 0, 0, 0]);
      await page.click('#btn-code-submit');
      await page.waitForFunction(
        () => document.querySelector('#code-feedback li')?.textContent.includes('0 0 0 0 — exact 0, misplaced 0'),
        null,
        { timeout: 5000 },
      );
      assert.match(await page.innerText('#code-summary'), /Exact: 0 · Misplaced: 0 · Guesses left: 11\./);

      await setGuess([1, 1, 3, 4]);
      await page.click('#btn-code-submit');
      await page.waitForFunction(
        () => document.querySelectorAll('#code-feedback li')[1]?.textContent.includes('exact 3, misplaced 0'),
        null,
        { timeout: 5000 },
      );

      await setGuess([1, 1, 3, 5]);
      await page.click('#btn-code-submit');
      await page.waitForFunction(
        () => document.querySelector('#code-summary')?.textContent.includes('Solved in 3 guesses.'),
        null,
        { timeout: 5000 },
      );

      // Submitting after the win is rejected without altering history.
      await page.click('#btn-code-submit');
      await page.waitForFunction(
        () => document.querySelector('#code-summary')?.textContent.includes('Code game unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#code-feedback').childElementCount), 3);

      // Exhausting the guess budget loses and reveals the code; a further
      // submit keeps the reveal instead of replacing it with an error.
      await page.click('#btn-code-new');
      await page.waitForFunction(
        () => document.querySelector('#code-summary')?.textContent.includes('guess the 4-peg code in 12 guesses.'),
        null,
        { timeout: 5000 },
      );
      await setGuess([1, 1, 1, 1]);
      for (let i = 0; i < 12; i++) await page.click('#btn-code-submit');
      await page.waitForFunction(
        () => document.querySelector('#code-summary')?.textContent.includes('Out of guesses — the code was 0 4 3 3.'),
        null,
        { timeout: 5000 },
      );
      await page.click('#btn-code-submit');
      await page.waitForFunction(
        () => document.querySelector('#code-summary')?.textContent.includes('Out of guesses — the code was 0 4 3 3.'),
        null,
        { timeout: 5000 },
      );

      // A fresh game resets feedback and summary.
      await page.click('#btn-code-new');
      await page.waitForFunction(
        () => document.querySelector('#code-summary')?.textContent.includes('guess the 4-peg code in 12 guesses.'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#code-feedback').childElementCount), 0);
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'codebreak panel deal/score/win/reject/renew flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('codebreak-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
