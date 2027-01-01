import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import { sleTrackDeck } from '../../src/private/sle-practice.mjs';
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
      // GC-SLE checklist 5.1: separate Private SLE track works offline without storage/mic/external links.
      assert.equal(
        await page.locator('#sle-track-panel').isVisible(),
        true,
        'SLE track panel visible in Private practice',
      );
      assert.equal(await page.locator('#sle-track-strands button').count(), 4);
      assert.equal(await page.locator('#sle-track-levels button').count(), 4);
      assert.match((await page.innerText('#sle-track-meta')) || '', /Practice level A/);
      assert.equal(await page.locator('#sle-track-prompt').getAttribute('lang'), 'fr');
      assert.equal(await page.locator('#sle-track-draft').getAttribute('lang'), 'fr');
      assert.equal(await page.locator('#sle-track-draft').getAttribute('spellcheck'), 'false');
      const firstSle = sleTrackDeck('parcours', 'all')[0];
      const wrongSleIdx = (firstSle.answer + 1) % 4;
      await page.locator('#sle-track-options button').nth(wrongSleIdx).click();
      assert.equal(await page.locator('#sle-track-answer').isHidden(), true, 'choice does not auto-reveal');
      await page.fill('#sle-track-draft', 'SLE_BROUILLON_NON_SAUVEGARDE');
      await page.click('#btn-sle-track-reveal');
      assert.equal(await page.locator('#sle-track-answer').isVisible(), true);
      assert.equal(await page.locator('#sle-track-answer').getAttribute('lang'), 'fr');
      assert.match((await page.innerText('#sle-track-verdict')) || '', /Incorrect/);
      assert.equal(await page.inputValue('#sle-track-draft'), 'SLE_BROUILLON_NON_SAUVEGARDE');
      await page.click('#btn-sle-track-skip');
      assert.equal(await page.inputValue('#sle-track-draft'), '', 'skip clears SLE track draft');
      assert.match((await page.innerText('#sle-track-status')) || '', /neutral|non-official/i);
      await page.click('#sle-track-levels button[data-sle-level="C"]');
      assert.match((await page.innerText('#sle-track-meta')) || '', /1 \/ 9/);
      await page.click('#sle-track-strands button[data-sle-strand="oral"]');
      assert.equal(await page.locator('#sle-track-options button').count(), 0);
      assert.equal(await page.locator('#sle-track-draft-wrap').isHidden(), true);
      await page.click('#btn-sle-track-reveal');
      assert.equal(await page.locator('#sle-track-answer').isVisible(), true);
      await page.click('#btn-sle-track-done');
      assert.match((await page.innerText('#sle-track-instruction')) || '', /Session ended/);
      assert.equal(await page.locator('#sle-track-prompt').innerText(), '', 'no English text inside lang=fr prompt');
      await page.click('#btn-sle-track-resume');
      assert.equal(await page.locator('#btn-sle-track-resume').isHidden(), true);
      await page.locator('#sle-track-strands button[data-sle-strand="lecture"]').click();
      await page.locator('#sle-track-options button').nth(0).focus();
      await page.keyboard.press('Enter');
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('data-sle-index')),
        '0',
        'keyboard focus stays on chosen SLE option',
      );
      await page.click('#btn-sle-track-done');
      await page.click('#btn-sle-track-skip');
      assert.equal(
        await page.locator('#btn-sle-track-resume').isVisible(),
        true,
        'Skip after Done must not silently resume session',
      );
      await page.click('#btn-sle-track-resume');
      await page.locator('#sle-track-strands button[data-sle-strand="oral"]').focus();
      await page.keyboard.press('Enter');
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('data-sle-strand')),
        'oral',
        'focus restored on strand chip',
      );
      await page.click('#btn-sle-track-done');
      assert.notEqual(await page.innerText('#sle-track-status'), '');
      await page.click('#btn-erase');
      assert.equal(await page.innerText('#sle-track-status'), '', 'SLE status cleared on Erase/reset');
      assert.equal(await read(), null, 'SLE track writes nothing to localStorage');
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
        const rectsBad = await layoutPage.evaluate(() =>
          ['#lesson-prompt', '#model-box', '#draft-input'].filter((s) => {
            const el = document.querySelector(s);
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.left < -1 || r.right > window.innerWidth + 1);
          }),
        );
        assert.deepEqual(rectsBad, [], `${lesson.id} element rect outside viewport: ${JSON.stringify(rectsBad)}`);
      }
      await layoutPage.click('#sle-track-levels button[data-sle-level="C"]');
      for (let i = 0; i < 9; i++) {
        await layoutPage.click('#btn-sle-track-reveal');
        const geom = await layoutPage.evaluate(() => {
          const sels = [
            '#sle-track-context',
            '#sle-track-prompt',
            '#sle-track-instruction',
            '#sle-track-answer',
            '#sle-track-options button',
            '#french-ref-citations p',
          ];
          const bad = [];
          for (const sel of sels) {
            for (const el of document.querySelectorAll(sel)) {
              const r = el.getBoundingClientRect();
              if (r.width > 0 && (r.left < -1 || r.right > window.innerWidth + 1)) bad.push([sel, r.left, r.right]);
              if (el.matches('button') && (r.height < 44 || r.width < 44))
                bad.push([sel + ' target', r.width, r.height]);
            }
          }
          return {
            bad,
            ansVisible: !document.getElementById('sle-track-answer')?.hidden,
            ansLang: document.getElementById('sle-track-answer')?.getAttribute('lang'),
          };
        });
        assert.deepEqual(
          geom.bad,
          [],
          `SLE element out of viewport or <44px target at item ${i}: ${JSON.stringify(geom.bad)}`,
        );
        assert.equal(geom.ansVisible, true);
        assert.equal(geom.ansLang, 'fr');
        await layoutPage.click('#btn-sle-track-skip');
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
      method: '200% root font-size (lighthouse-qa convention) + per-element bounding rects + 44px target checks',
      sleCItemsChecked: 9,
    },
  },
});
