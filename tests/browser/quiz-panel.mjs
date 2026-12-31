import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { getWorkspaceBinding, writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { privateOrigin } = await servers.start();
console.log(getWorkspaceBinding().artifactSha256);

const BANK = JSON.stringify([
  { id: 'q1', prompt: 'Capital of France?', options: ['Paris', 'Lyon', 'Nice'], answer: 'Paris' },
  { id: 'q2', prompt: '2 + 2 = ?', options: ['3', '4'], answer: '4' },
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

      // Malformed bank JSON is rejected without starting a session.
      await page.fill('#quiz-bank', '{oops');
      await page.click('#btn-quiz-start');
      await page.waitForFunction(
        () => document.querySelector('#quiz-summary')?.textContent.includes('Quiz unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#quiz-results').childElementCount), 0);

      // All-correct flow under a fixed seed.
      await page.fill('#quiz-bank', BANK);
      await page.fill('#quiz-seed', '7');
      await page.click('#btn-quiz-start');
      await page.waitForFunction(
        () => document.querySelector('#quiz-prompt')?.textContent === 'Capital of France?',
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'Paris', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#quiz-prompt')?.textContent === '2 + 2 = ?', null, {
        timeout: 5000,
      });
      await page.getByRole('button', { name: '4', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#quiz-summary')?.textContent.includes('Score: 2/2'),
        null,
        { timeout: 5000 },
      );
      const okText = await page.innerText('#quiz-results');
      assert.match(okText, /q1: correct/);
      assert.match(okText, /q2: correct/);

      // Explicit id q2 plus an omitted id must not collide on the q2 fallback.
      await page.fill(
        '#quiz-bank',
        JSON.stringify([
          { id: 'q2', prompt: 'Fallback one?', options: ['Yes', 'No'], answer: 'Yes' },
          { prompt: 'Fallback two?', options: ['Yes', 'No'], answer: 'No' },
        ]),
      );
      await page.click('#btn-quiz-start');
      await page.waitForFunction(() => document.querySelector('#quiz-prompt')?.textContent === 'Fallback one?', null, {
        timeout: 5000,
      });
      await page.getByRole('button', { name: 'Yes', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#quiz-prompt')?.textContent === 'Fallback two?', null, {
        timeout: 5000,
      });
      await page.getByRole('button', { name: 'No', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#quiz-summary')?.textContent.includes('Score: 2/2'),
        null,
        { timeout: 5000 },
      );

      // Restarted all-wrong flow.
      await page.fill('#quiz-bank', BANK);
      await page.click('#btn-quiz-start');
      await page.waitForFunction(
        () => document.querySelector('#quiz-prompt')?.textContent === 'Capital of France?',
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'Lyon', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#quiz-prompt')?.textContent === '2 + 2 = ?', null, {
        timeout: 5000,
      });
      await page.getByRole('button', { name: '3', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#quiz-summary')?.textContent.includes('Score: 0/2'),
        null,
        { timeout: 5000 },
      );
      const badText = await page.innerText('#quiz-results');
      assert.match(badText, /q1: incorrect/);
      assert.match(badText, /q2: incorrect/);
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'quiz panel invalid/correct/incorrect flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('quiz-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
