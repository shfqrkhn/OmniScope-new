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

      // Playing before any drill is a guarded no-op.
      await page.click('#btn-ear-play');
      await page.waitForFunction(
        () => document.querySelector('#ear-summary')?.textContent.includes('No drill yet'),
        null,
        { timeout: 5000 },
      );

      // First drill uses the pinned seed-100 question and option set.
      await page.click('#btn-ear-new');
      await page.waitForFunction(
        () => document.querySelector('#ear-prompt')?.textContent === 'Which interval is this?',
        null,
        { timeout: 5000 },
      );
      const optionNames = await page.evaluate(() =>
        [...document.querySelectorAll('#ear-options button')]
          .map((b) => b.textContent)
          .sort()
          .join(','),
      );
      assert.equal(optionNames, 'major third,minor third,perfect fourth,tritone');

      // Tone playback branches on in-page audio capability.
      const hasAudio = await page.evaluate(() => 'AudioContext' in globalThis || 'webkitAudioContext' in globalThis);
      await page.click('#btn-ear-play');
      if (hasAudio) {
        await page.waitForFunction(
          () => document.querySelector('#ear-summary')?.textContent.includes('Playing base tone'),
          null,
          { timeout: 5000 },
        );
      } else {
        await page.waitForFunction(
          () => document.querySelector('#ear-summary')?.textContent.includes('Audio unavailable'),
          null,
          { timeout: 5000 },
        );
      }

      // Wrong option is graded not-yet, then the correct option succeeds.
      await page.getByRole('button', { name: 'tritone', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#ear-summary')?.textContent.includes('Not yet — try again.'),
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'minor third', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#ear-summary')?.textContent.includes('Correct.'), null, {
        timeout: 5000,
      });

      // A fresh drill rebuilds options and clears the summary.
      await page.click('#btn-ear-new');
      await page.waitForFunction(() => document.querySelector('#ear-summary')?.textContent === '', null, {
        timeout: 5000,
      });
      assert.equal(await page.evaluate(() => document.querySelector('#ear-options').childElementCount), 4);
      assert.deepEqual(outbound, []);
      console.log(engine.name(), `ear panel guard/drill/play(audio=${hasAudio})/grade/reset flows passed`);
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('ear-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
