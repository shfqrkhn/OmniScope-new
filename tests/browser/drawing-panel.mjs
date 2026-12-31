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

      // Empty canvas starts with a zeroed text summary.
      assert.equal(await page.getAttribute('#draw-canvas', 'aria-label'), 'Drawing canvas');
      assert.match(await page.innerText('#draw-summary'), /Strokes: 0 · Points: 0\./);

      // A pointer drag records one stroke.
      await page.locator('#draw-canvas').scrollIntoViewIfNeeded();
      const box = await page.locator('#draw-canvas').boundingBox();
      assert.ok(box !== null);
      await page.mouse.move(box.x + 20, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(box.x + 80, box.y + 60, { steps: 5 });
      await page.mouse.up();
      await page.waitForFunction(
        () => /Strokes: 1 · Points: [2-9]\d*\./.test(document.querySelector('#draw-summary')?.textContent ?? ''),
        null,
        { timeout: 5000 },
      );

      // Simplification keeps the stroke count and reports the new totals.
      await page.click('#btn-draw-simplify');
      await page.waitForFunction(
        () => (document.querySelector('#draw-summary')?.textContent ?? '').startsWith('Strokes: 1 · Points: '),
        null,
        { timeout: 5000 },
      );

      // Clearing returns to the zeroed summary.
      await page.click('#btn-draw-clear');
      await page.waitForFunction(
        () => document.querySelector('#draw-summary')?.textContent.includes('Strokes: 0 · Points: 0.'),
        null,
        { timeout: 5000 },
      );
      // A drag crossing the canvas edge still commits (clamped points).
      await page.locator('#draw-canvas').scrollIntoViewIfNeeded();
      const box2 = await page.locator('#draw-canvas').boundingBox();
      assert.ok(box2 !== null);
      await page.mouse.move(box2.x + 30, box2.y + 30);
      await page.mouse.down();
      await page.mouse.move(box2.x + box2.width + 120, box2.y + box2.height + 80, { steps: 4 });
      await page.mouse.up();
      await page.waitForFunction(
        () => /Strokes: 1 · Points: [2-9]\d*\./.test(document.querySelector('#draw-summary')?.textContent ?? ''),
        null,
        { timeout: 5000 },
      );
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'drawing panel deal/draw/simplify/clear/clamp flows passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('drawing-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
