import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import { getWorkspaceBinding, writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { privateOrigin } = await servers.start();
const marker = 'SYNTHETIC_DRAFT_B1';
const key = 'omniscope_private_v1';
console.log(getWorkspaceBinding().artifactSha256);
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const ctx = await browser.newContext();
      const outbound = [];
      await ctx.route('**/*', (route) => {
        const req = route.request();
        if (new URL(req.url()).origin === privateOrigin && req.method() === 'GET' && !req.url().includes(marker))
          return route.continue();
        outbound.push(req.method());
        return route.abort();
      });
      const page = await ctx.newPage();
      const draft = page.locator('#draft-input');
      const summary = () => page.innerText('#practice-summary');
      const read = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
      const clean = async () => {
        assert.equal(await draft.inputValue(), '');
        assert.equal(
          await page.evaluate((m) => JSON.stringify([localStorage, sessionStorage]).includes(m), marker),
          false,
        );
      };
      await page.goto(privateOrigin, { waitUntil: 'networkidle' });
      assert.equal(await page.isChecked('#chk-adaptation'), false);
      await page.selectOption('#level-filter', 'all');
      assert.equal(BUNDLED_LESSONS.length, 12);
      // French layout & language-tag pins (GC-SLE checklist 5.5).
      assert.equal(await draft.getAttribute('lang'), 'fr', 'draft input is French recall -> lang="fr"');
      assert.equal(await draft.getAttribute('spellcheck'), 'false');
      assert.equal(await page.locator('#lesson-prompt').getAttribute('lang'), 'fr');
      assert.equal(await page.locator('#model-box').getAttribute('lang'), null, 'model translation stays English');
      const firstOptText = await page.locator('#lesson-select option').first().innerText();
      assert.ok(firstOptText.includes('Lesson 1 (beginner)'), firstOptText);
      assert.ok(
        firstOptText.includes(BUNDLED_LESSONS[0].prompt.slice(0, 20)),
        `option label carries topic cue: ${firstOptText}`,
      );
      await ctx.setOffline(true);
      for (const lesson of BUNDLED_LESSONS) {
        await page.selectOption('#lesson-select', lesson.id);
        assert.equal(await page.textContent('#lesson-prompt'), lesson.prompt);
        await draft.fill(marker);
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'btn-reveal');
        await page.keyboard.press('Enter');
        assert.equal(await page.innerText('#model-box'), 'Model answer: ' + lesson.model);
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await clean();
        assert.match(
          await page.innerText('#practice-history'),
          new RegExp(`Lesson ${BUNDLED_LESSONS.indexOf(lesson) + 1} `),
        );
      }
      await page.press('#btn-undo', 'Enter');
      assert.match(await summary(), /11\/12/);
      await page.press('#chk-adaptation', 'Space');
      assert.equal(await page.isChecked('#chk-adaptation'), true);
      await page.press('#btn-undo', 'Enter');
      assert.equal(await page.isChecked('#chk-adaptation'), false);
      assert.equal(await read(), null, 'G0: nothing private is written');
      await draft.fill(marker);
      await page.close();
      await ctx.setOffline(false);
      const reopened = await ctx.newPage();
      await reopened.goto(privateOrigin, { waitUntil: 'networkidle' });
      assert.equal(await reopened.inputValue('#draft-input'), '');
      assert.match(await reopened.innerText('#practice-summary'), /0\/12/);
      await reopened.selectOption('#lesson-select', 'fr_01');
      await reopened.click('#btn-rate-ready');
      const other = await ctx.newPage();
      await other.goto(privateOrigin, { waitUntil: 'networkidle' });
      await ctx.setOffline(true);
      await reopened.fill('#draft-input', marker);
      await other.press('#btn-erase', 'Enter');
      await reopened.waitForFunction(
        () => document.querySelector('#practice-summary').textContent.includes('0/12'),
        null,
        { timeout: 4000 },
      );
      await reopened.waitForFunction(() => document.querySelector('#draft-input').value === '', null, {
        timeout: 4000,
      });
      assert.equal(await reopened.inputValue('#draft-input'), '', 'Erase must clear the other tab draft');
      await reopened.fill('#draft-input', marker);
      await other.press('#btn-erase', 'Enter');
      await reopened.waitForFunction(() => document.querySelector('#draft-input').value === '', null, {
        timeout: 4000,
      });
      // A5: the export gate lives in the handler, not only in the disabled
      // attribute — forcing the button enabled must still refuse to export.
      await reopened.click('[data-tab="backup"]');
      await reopened.evaluate(() => document.getElementById('btn-export-backup')?.removeAttribute('disabled'));
      await reopened.click('#btn-export-backup');
      await reopened.waitForFunction(
        () => document.querySelector('#status-live')?.textContent.includes('disabled until the P5'),
        null,
        { timeout: 4000 },
      );
      // French-layout pass: every French prompt + long draft + revealed model at 320x568 and 200% text zoom.
      await ctx.setOffline(false);
      const layoutPage = await ctx.newPage();
      await layoutPage.setViewportSize({ width: 320, height: 568 });
      await layoutPage.goto(privateOrigin, { waitUntil: 'networkidle' });
      await layoutPage.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      for (const lesson of BUNDLED_LESSONS) {
        await layoutPage.selectOption('#lesson-select', lesson.id);
        await layoutPage.fill('#draft-input', lesson.prompt + ' '.repeat(20));
        await layoutPage.click('#btn-reveal');
        const layout = await layoutPage.evaluate(() => ({
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          promptLang: document.getElementById('lesson-prompt')?.getAttribute('lang'),
          modelVisible: !document.getElementById('model-box')?.hidden,
          modelRight: document.getElementById('model-box')?.getBoundingClientRect().right ?? 0,
        }));
        assert.equal(layout.overflowX, false, `French layout overflowed for ${lesson.id} at 320px/200% zoom`);
        assert.equal(layout.promptLang, 'fr');
        assert.equal(layout.modelVisible, true);
        assert.ok(layout.modelRight <= 321, `${lesson.id} model box extends past viewport (${layout.modelRight})`);
      }
      await layoutPage.evaluate(() => {
        document.documentElement.style.fontSize = '';
      });
      await layoutPage.close();
      await ctx.setOffline(true);
      assert.deepEqual(outbound, []);
      console.log(
        engine.name(),
        '12 displays, offline keyboard ratings, undo, opt-in, loopback reopen, cross-tab erase passed',
      );
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('practice-flow', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: {
    engines: ['chromium', 'webkit'],
    frenchLayout: {
      viewport: '320x568',
      textZoom: '200%',
      lessonsChecked: BUNDLED_LESSONS.length,
      langTagsChecked: true,
    },
  },
});
