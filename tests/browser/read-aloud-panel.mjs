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

      // Blank passage is rejected without listing chunks.
      await page.fill('#read-passage', '   ');
      await page.click('#btn-read-split');
      await page.waitForFunction(
        () => document.querySelector('#read-summary')?.textContent.includes('Read-aloud unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#read-chunks').childElementCount), 0);

      // Valid passage: large text, chunks, speak button, word game.
      await page.fill('#read-passage', 'le chat dort. le chien court vite.');
      await page.click('#btn-read-split');
      await page.waitForFunction(
        () => document.querySelector('#read-summary')?.textContent.includes('Chunks: 2'),
        null,
        { timeout: 5000 },
      );
      assert.match(await page.innerText('#read-large'), /le chat dort\. le chien court vite\./);
      assert.match(await page.innerText('#read-chunks'), /le chat dort\./);
      assert.match(await page.innerText('#read-chunks'), /le chien court vite\./);

      const hasSpeech = await page.evaluate(() => 'speechSynthesis' in globalThis);
      await page.locator('#read-chunks li').first().getByRole('button', { name: 'Speak', exact: true }).click();
      if (hasSpeech) {
        await page.waitForFunction(
          () => document.querySelector('#read-summary')?.textContent.includes('Speaking chunk 1 of 2.'),
          null,
          { timeout: 5000 },
        );
      } else {
        await page.waitForFunction(
          () => document.querySelector('#read-summary')?.textContent.includes('Speech unavailable in this browser.'),
          null,
          { timeout: 5000 },
        );
      }

      await page.locator('#read-chunks li').nth(1).getByRole('button', { name: 'Speak', exact: true }).click();
      if (hasSpeech) {
        await page.waitForFunction(
          () => document.querySelector('#read-summary')?.textContent.includes('Speaking chunk 2 of 2.'),
          null,
          { timeout: 5000 },
        );
      } else {
        await page.waitForFunction(
          () => document.querySelector('#read-summary')?.textContent.includes('Speech unavailable in this browser.'),
          null,
          { timeout: 5000 },
        );
      }

      await page.waitForFunction(
        () => document.querySelector('#read-game-prompt')?.textContent === 'Find the word: le',
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'dort', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#read-game-summary')?.textContent.includes('Not yet — try again.'),
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'le', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#read-game-summary')?.textContent.includes('Correct.'),
        null,
        { timeout: 5000 },
      );
      // Re-splitting a blank passage clears chunks, large text, and game.
      await page.fill('#read-passage', '   ');
      await page.click('#btn-read-split');
      await page.waitForFunction(
        () => document.querySelector('#read-summary')?.textContent.includes('Read-aloud unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#read-chunks').childElementCount), 0);
      assert.equal(await page.evaluate(() => document.querySelector('#read-large').textContent), '');
      assert.equal(await page.evaluate(() => document.querySelector('#read-game-prompt').textContent), '');
      assert.deepEqual(outbound, []);
      console.log(engine.name(), `read-aloud panel invalid/chunks/speak(speech=${hasSpeech})/game passed`);
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('read-aloud-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
