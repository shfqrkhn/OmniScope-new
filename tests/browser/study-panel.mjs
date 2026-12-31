import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { getWorkspaceBinding, writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { privateOrigin } = await servers.start();
console.log(getWorkspaceBinding().artifactSha256);

const UNITS = JSON.stringify([
  {
    id: 'u1',
    concept: 'Assets increase with debits.',
    check: { prompt: 'Assets increase with a debit or credit?', options: ['Debit', 'Credit'], answer: 'Debit' },
  },
  {
    id: 'u2',
    concept: 'Liabilities are claims owed.',
    check: { prompt: 'A liability is owed to whom?', options: ['Owners', 'Creditors'], answer: 'Creditors' },
  },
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

      // Malformed units JSON is rejected without starting a session.
      await page.fill('#study-units', '{oops');
      await page.click('#btn-study-start');
      await page.waitForFunction(
        () => document.querySelector('#study-summary')?.textContent.includes('Study unavailable'),
        null,
        { timeout: 5000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#study-results').childElementCount), 0);

      // Wrong answer stays on the unit; correct answers advance to completion.
      await page.fill('#study-units', UNITS);
      await page.click('#btn-study-start');
      await page.waitForFunction(
        () => document.querySelector('#study-concept')?.textContent === 'Assets increase with debits.',
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'Credit', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#study-progress')?.textContent === 'Unit 1 of 2', null, {
        timeout: 5000,
      });
      assert.equal(await page.textContent('#study-concept'), 'Assets increase with debits.');
      await page.getByRole('button', { name: 'Debit', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#study-concept')?.textContent === 'Liabilities are claims owed.',
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'Creditors', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#study-summary')?.textContent.includes('Study complete: 2/2 units.'),
        null,
        { timeout: 5000 },
      );
      const resultsText = await page.innerText('#study-results');
      assert.match(resultsText, /u1: passed after 1 wrong attempt/);
      assert.match(resultsText, /u2: passed/);

      // Prototype-named ids passed first-try render plain 'passed' lines.
      await page.fill(
        '#study-units',
        JSON.stringify([
          { id: 'toString', concept: 'Proto one?', check: { prompt: 'P1?', options: ['Yes', 'No'], answer: 'Yes' } },
          { id: '__proto__', concept: 'Proto two?', check: { prompt: 'P2?', options: ['Yes', 'No'], answer: 'Yes' } },
        ]),
      );
      await page.click('#btn-study-start');
      await page.waitForFunction(() => document.querySelector('#study-concept')?.textContent === 'Proto one?', null, {
        timeout: 5000,
      });
      await page.getByRole('button', { name: 'Yes', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#study-concept')?.textContent === 'Proto two?', null, {
        timeout: 5000,
      });
      await page.getByRole('button', { name: 'Yes', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#study-summary')?.textContent.includes('Study complete: 2/2 units.'),
        null,
        { timeout: 5000 },
      );
      const protoText = await page.innerText('#study-results');
      assert.match(protoText, /toString: passed$/m);
      assert.match(protoText, /__proto__: passed$/m);
      assert.doesNotMatch(protoText, /wrong attempt/);

      // Omitted ids receive collision-free fallbacks and still complete.
      await page.fill(
        '#study-units',
        JSON.stringify([
          { concept: 'Fallback one?', check: { prompt: 'F1?', options: ['Yes', 'No'], answer: 'Yes' } },
          { concept: 'Fallback two?', check: { prompt: 'F2?', options: ['Yes', 'No'], answer: 'Yes' } },
        ]),
      );
      await page.click('#btn-study-start');
      await page.waitForFunction(
        () => document.querySelector('#study-concept')?.textContent === 'Fallback one?',
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'Yes', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#study-concept')?.textContent === 'Fallback two?',
        null,
        { timeout: 5000 },
      );
      await page.getByRole('button', { name: 'Yes', exact: true }).click();
      await page.waitForFunction(
        () => document.querySelector('#study-summary')?.textContent.includes('Study complete: 2/2 units.'),
        null,
        { timeout: 5000 },
      );
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'study panel invalid/gated/completion flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('study-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
