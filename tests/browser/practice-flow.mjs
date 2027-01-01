import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import { PRACTICE_EN_STRINGS } from '../../src/private/practice-strings.mjs';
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

      // GC-SLE 5.4 + 2.4 (OS half): R07 learned edit/remove/undo/reset, one-restart long absence and consent offer-pause UI.
      const r07Page = await ctx.newPage();
      r07Page.setDefaultTimeout(8000);
      try {
        await r07Page.goto(privateOrigin, { waitUntil: 'networkidle' });
        assert.equal(await r07Page.isChecked('#chk-offer-skip-consent'), false, 'offer skip consent off by default');
        assert.equal(await r07Page.locator('#french-offer-pause-banner').isHidden(), true);

        // Complete two H9 lessons to create learned rows.
        await r07Page.selectOption('#lesson-select', 'fr_01');
        await r07Page.click('#btn-rate-ready');
        await r07Page.selectOption('#lesson-select', 'fr_02');
        await r07Page.click('#btn-rate-repeat');
        assert.match(await r07Page.innerText('#practice-summary'), /2\/12/);
        assert.equal(await r07Page.locator('#practice-history li').count(), 2);
        const lesson2Text = () =>
          r07Page.evaluate(
            () =>
              [...document.querySelectorAll('#practice-history li')]
                .map((li) => li.textContent)
                .find((t) => t.includes('Lesson 2 —')) || '',
          );
        assert.match(await lesson2Text(), /Lesson 2 — repeat/);

        // Edit learned rating via row control -> repeat becomes ready; global Undo reverts.
        await r07Page.locator('button[data-practice-edit="fr_02"]').click();
        assert.match(await lesson2Text(), /Lesson 2 — ready/, 'learned rating edited in history row');
        await r07Page.click('#btn-undo');
        assert.match(await lesson2Text(), /Lesson 2 — repeat/, 'undo reverts learned rating edit');

        // Remove learned entry -> row gone; Undo restores.
        await r07Page.locator('button[data-practice-remove="fr_01"]').click();
        assert.equal(
          await r07Page.locator('#practice-history li').count(),
          1,
          'removed learned entry removed from list',
        );
        await r07Page.click('#btn-undo');
        assert.equal(await r07Page.locator('#practice-history li').count(), 2, 'undo restores removed learned row');

        // Dedicated reset-learned control resets adaptation off and learned history, keeping undo available.
        await r07Page.check('#chk-adaptation');
        await r07Page.click('#btn-reset-learned');
        assert.equal(await r07Page.isChecked('#chk-adaptation'), false, 'reset-learned resets adaptation off');
        assert.match(await r07Page.innerText('#practice-summary'), /0\/12/);
        assert.match(await r07Page.innerText('#practice-summary'), /Adaptation: OFF/);
        assert.match(await r07Page.innerText('#status-live'), /Learned preferences|reset/i);
        await r07Page.click('#btn-undo');
        assert.equal(
          await r07Page.locator('#practice-history li').count(),
          2,
          'undo restores learned rows after reset',
        );
        assert.equal(await r07Page.isChecked('#chk-adaptation'), true, 'undo restores prior adaptation opt-in');
        assert.equal(
          await r07Page.evaluate(() => localStorage.getItem('omniscope_private_v1')),
          null,
          'R07 actions write no localStorage',
        );

        // Offer-pause consent rule: no count without consent -> 2 skips + consent on -> 2 skips -> banner hidden until next voluntary visit.
        await r07Page.click('#btn-skip-french-offer');
        assert.match(await r07Page.innerText('#french-offer-status'), /consent is off/i);
        assert.equal(await r07Page.locator('#french-offer-pause-banner').isHidden(), true);
        await r07Page.check('#chk-offer-skip-consent');
        await r07Page.click('#btn-skip-french-offer');
        await r07Page.click('#btn-skip-french-offer');
        assert.equal(
          await r07Page.locator('#french-offer-pause-banner').isHidden(),
          true,
          'no immediate pause popup after 2nd offer skip',
        );
        const offerStatusBeforeInCardSkip = await r07Page.innerText('#french-offer-status');
        await r07Page.click('#btn-skip-lesson');
        assert.equal(
          await r07Page.innerText('#french-offer-status'),
          offerStatusBeforeInCardSkip,
          'in-card lesson skip is separate from offer skip',
        );

        // Voluntary visit: switch to Place tab then back to Practice tab.
        await r07Page.click('[data-tab="place"]');
        await r07Page.locator('#view-place').waitFor({ state: 'visible' });
        await r07Page.click('[data-tab="practice"]');
        await r07Page.locator('#french-offer-pause-banner').waitFor({ state: 'visible' });

        // Pause acceptance + focus restoration to visible Resume offers button.
        await r07Page.click('#btn-french-offer-pause-yes');
        assert.equal(await r07Page.locator('#french-offer-pause-banner').isHidden(), true);
        assert.equal(await r07Page.locator('#btn-french-offers-resume').isVisible(), true);
        assert.equal(
          await r07Page.evaluate(() => document.activeElement?.id),
          'btn-french-offers-resume',
          'focus moves to visible Resume French offers after pausing',
        );
        await r07Page.click('#btn-skip-french-offer');
        assert.equal(await r07Page.locator('#french-offer-pause-banner').isHidden(), true, 'no choice while paused');
        await r07Page.click('#btn-french-offers-resume');
        assert.equal(await r07Page.locator('#btn-french-offers-resume').isHidden(), true);

        // Dismiss path never nags without two fresh skips.
        await r07Page.click('#btn-skip-french-offer');
        await r07Page.click('#btn-skip-french-offer');
        await r07Page.click('[data-tab="place"]');
        await r07Page.locator('#view-place').waitFor({ state: 'visible' });
        await r07Page.click('[data-tab="practice"]');
        await r07Page.locator('#french-offer-pause-banner').waitFor({ state: 'visible' });
        await r07Page.click('#btn-french-offer-pause-no');
        await r07Page.locator('#french-offer-pause-banner').waitFor({ state: 'hidden' });
        await r07Page.click('[data-tab="place"]');
        await r07Page.locator('#view-place').waitFor({ state: 'visible' });
        await r07Page.click('[data-tab="practice"]');
        await r07Page.locator('#view-practice').waitFor({ state: 'visible' });
        assert.equal(
          await r07Page.locator('#french-offer-pause-banner').isHidden(),
          true,
          'dismissed choice does not nag',
        );

        // Erase clears offer consent/skip state too (R13 learned state).
        await r07Page.click('#btn-erase');
        assert.equal(await r07Page.isChecked('#chk-offer-skip-consent'), false, 'Erase resets offer consent');
        assert.equal(await r07Page.locator('#btn-french-offers-resume').isHidden(), true, 'Erase clears paused offers');
        assert.equal(await r07Page.innerText('#french-offer-status'), '', 'Erase clears offer status text');
        // Fan-in on 88e67d9 behavioral pins (F1, F3, F4, Cold M1/M2/L1):
        // (a) F4: "Reset learned preferences only" must not reset offer-skip counter (generic Undo not needed for offer state).
        await r07Page.check('#chk-offer-skip-consent');
        await r07Page.click('#btn-skip-french-offer'); // 1st skip counted
        await r07Page.selectOption('#lesson-select', 'fr_01');
        await r07Page.click('#btn-rate-ready');
        assert.equal(await r07Page.locator('#practice-history li').count(), 1);
        await r07Page.click('#btn-reset-learned');
        assert.equal(await r07Page.locator('#practice-history li').count(), 0, 'reset-learned clears learned rows');
        await r07Page.click('#btn-skip-french-offer'); // 2nd skip if counter survived reset-learned
        assert.equal(
          await r07Page.innerText('#french-offer-status'),
          PRACTICE_EN_STRINGS.offerPause.statusPendingVisit,
          'offer skip counter survives "Reset learned preferences only" so second skip queues next-visit pause',
        );
        await r07Page.click('#btn-erase'); // clear pending offer round for clean next step
        assert.equal(await r07Page.innerText('#french-offer-status'), '');

        // (b) F1: cross-tab remote erase clears #french-offer-status text as well as in-memory offer state.
        await r07Page.check('#chk-offer-skip-consent');
        await r07Page.click('#btn-skip-french-offer');
        await r07Page.click('#btn-skip-french-offer');
        assert.notEqual(await r07Page.innerText('#french-offer-status'), '');
        await r07Page.evaluate(() => {
          globalThis.dispatchEvent(
            new StorageEvent('storage', { key: 'omniscope_private_erase_signal', newValue: 'erase' }),
          );
        });
        assert.equal(
          await r07Page.innerText('#french-offer-status'),
          '',
          'remote erase clears stale #french-offer-status text',
        );
        assert.equal(await r07Page.isChecked('#chk-offer-skip-consent'), false);

        // (c) F3: non-erase STORAGE_KEY write from another tab while persistence is off must not clobber session R07 state.
        await r07Page.selectOption('#lesson-select', 'fr_01');
        await r07Page.click('#btn-rate-ready');
        assert.equal(await r07Page.locator('#practice-history li').count(), 1);
        await r07Page.evaluate((k) => {
          const otherTabPayload = JSON.stringify({
            preferences: { schema: 1, adaptation: false, paused: false, skips: 0 },
            practice: [],
            offerPauseChoice: false,
            sessionUndo: null,
          });
          globalThis.localStorage.setItem(k, otherTabPayload);
          globalThis.dispatchEvent(new StorageEvent('storage', { key: k, newValue: otherTabPayload }));
        }, key);
        assert.equal(
          await r07Page.locator('#practice-history li').count(),
          1,
          'foreign non-null STORAGE_KEY storage event does not wipe in-memory session practice history',
        );
        await r07Page.click('#btn-erase');
        assert.equal(await r07Page.evaluate(() => localStorage.getItem('omniscope_private_v1')), null);

        // (d) Cold M2: voluntary Practice visit that reveals pause choice moves focus to Pause French offers button (handles startViewTransition timing).
        assert.equal(await r07Page.getAttribute('#french-offer-pause-banner', 'role'), 'group');
        await r07Page.check('#chk-offer-skip-consent');
        await r07Page.click('#btn-skip-french-offer');
        await r07Page.click('#btn-skip-french-offer');
        await r07Page.click('[data-tab="place"]');
        await r07Page.locator('#view-place').waitFor({ state: 'visible' });
        await r07Page.click('[data-tab="practice"]');
        await r07Page.locator('#french-offer-pause-banner').waitFor({ state: 'visible' });
        await r07Page.waitForFunction(
          () => document.activeElement && document.activeElement.id === 'btn-french-offer-pause-yes',
        );
        await r07Page.click('#btn-french-offer-pause-no');
        await r07Page.locator('#french-offer-pause-banner').waitFor({ state: 'hidden' });

        // (e) Cold L1: list semantics preserved (role=list, non-flex li, inner flex row) and row label intact.
        await r07Page.selectOption('#lesson-select', 'fr_01');
        await r07Page.click('#btn-rate-ready');
        const listSem = await r07Page.evaluate(() => {
          const ul = document.querySelector('#practice-history ul');
          const li = ul?.querySelector('li');
          const inner = li?.querySelector('.practice-history-row');
          return {
            ulRole: ul ? ul.getAttribute('role') : null,
            liDisplay: li ? getComputedStyle(li).display : null,
            innerDisplay: inner ? getComputedStyle(inner).display : null,
            liText: li ? li.textContent : '',
          };
        });
        assert.equal(listSem.ulRole, 'list', 'practice history ul has role=list');
        assert.notEqual(
          listSem.liDisplay,
          'flex',
          'li is not display:flex (Safari/VoiceOver marker suppression avoided)',
        );
        assert.equal(listSem.innerDisplay, 'flex', 'inner .practice-history-row div carries flex layout');
        assert.match(listSem.liText, /Lesson 1 — ready/);

        // (f) Cold M1: all 8 chrome label constants wired via textContent at boot; checkbox preserved inside label.
        const labelSync = await r07Page.evaluate(() => {
          const txt = (id) => document.getElementById(id)?.textContent ?? null;
          return {
            resetBtn: txt('btn-reset-learned'),
            absenceBtn: txt('btn-absence-restart'),
            consentLabel: txt('offer-skip-consent-label'),
            skipBtn: txt('btn-skip-french-offer'),
            pauseIntro: txt('french-offer-pause-intro'),
            pauseYes: txt('btn-french-offer-pause-yes'),
            pauseNo: txt('btn-french-offer-pause-no'),
            resumeBtn: txt('btn-french-offers-resume'),
            checkboxInsideLabel: Boolean(document.querySelector('label #chk-offer-skip-consent')),
          };
        });
        assert.deepEqual(labelSync, {
          resetBtn: PRACTICE_EN_STRINGS.settings.resetLearnedButton,
          absenceBtn: PRACTICE_EN_STRINGS.settings.absenceRestartButton,
          consentLabel: PRACTICE_EN_STRINGS.offerPause.consentLabel,
          skipBtn: PRACTICE_EN_STRINGS.offerPause.skipOfferButton,
          pauseIntro: PRACTICE_EN_STRINGS.offerPause.pauseChoiceIntro,
          pauseYes: PRACTICE_EN_STRINGS.offerPause.pauseYesButton,
          pauseNo: PRACTICE_EN_STRINGS.offerPause.pauseNoButton,
          resumeBtn: PRACTICE_EN_STRINGS.offerPause.resumeOffersButton,
          checkboxInsideLabel: true,
        });
        // Clean state for existing 320px/200% geometry block below:
        await r07Page.click('#btn-erase');
        assert.equal(await r07Page.evaluate(() => localStorage.getItem('omniscope_private_v1')), null);

        // 320px / 200% text bounding-rect & 44px target checks on new R07/offer controls:
        await r07Page.setViewportSize({ width: 320, height: 568 });
        await r07Page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
        await r07Page.selectOption('#lesson-select', 'fr_01');
        await r07Page.click('#btn-rate-ready');
        const newCtrlGeom = await r07Page.evaluate(() => {
          const sels = ['#btn-reset-learned', '#btn-skip-french-offer', '#practice-history button'];
          const bad = [];
          for (const sel of sels) {
            for (const el of document.querySelectorAll(sel)) {
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              if (r.left < -1 || r.right > window.innerWidth + 1 || r.height < 44 || r.width < 44)
                bad.push([sel, r.left, r.right, r.width, r.height]);
            }
          }
          return bad;
        });
        assert.deepEqual(
          newCtrlGeom,
          [],
          `new R07/offer controls within 320px viewport and >=44px targets: ${JSON.stringify(newCtrlGeom)}`,
        );
      } finally {
        await r07Page.close();
      }

      // Long-absence UI flow with fixture-dated saved record loaded from pre-existing localStorage (isolated context):
      const absCtx = await browser.newContext();
      try {
        await absCtx.addInitScript(() => {
          if (!sessionStorage.getItem('__abs_seeded')) {
            sessionStorage.setItem('__abs_seeded', '1');
            localStorage.setItem(
              'omniscope_private_v1',
              JSON.stringify({
                preferences: { schema: 1, adaptation: true, paused: true, skips: 2, lessonId: 'fr_03' },
                practice: [{ lessonId: 'fr_03', last: '2020-01-01T00:00:00Z', rating: 'ready' }],
                offerPauseChoice: false,
                sessionUndo: null,
              }),
            );
          }
        });
        const absPage = await absCtx.newPage();
        absPage.setDefaultTimeout(8000);
        await absPage.goto(privateOrigin, { waitUntil: 'networkidle' });
        assert.equal(
          await absPage.locator('#absence-banner').isVisible(),
          true,
          '14+ day old practice record shows absence banner',
        );
        await absPage.click('#btn-absence-restart');
        assert.equal(await absPage.locator('#absence-banner').isHidden(), true, 'one restart dismisses absence banner');
        assert.match(await absPage.innerText('#status-live'), /zero debt|Fresh session/i);
        assert.match(
          await absPage.innerText('#practice-summary'),
          /1\/12/,
          'absence restart keeps learned history rows',
        );
        await absPage.click('#btn-skip-lesson'); // trigger a render to confirm banner does not re-nag
        assert.equal(
          await absPage.locator('#absence-banner').isHidden(),
          true,
          'banner stays dismissed on subsequent renders',
        );
      } finally {
        await absCtx.close();
      }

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
      r07AndOfferPauseUiChecked: true,
    },
  },
});
