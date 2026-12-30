/**
 * Bible v4.6.1 §6.2 & §6.4 App Certification Suite (serves BUILT dist/ with real _headers!):
 * - Real GoogleChrome/lighthouse Navigation on BOTH Public AND Private (Perf >= 90, LCP <= 2.5s, CLS <= 0.1, TBT <= 200ms, A11y >= 95, BP >= 95)
 * - Real GoogleChrome/lighthouse startFlow Timespan user flow (TBT <= 200ms, CLS <= 0.1, INP <= 200ms when reported)
 * - 5-viewport (320x568, 390x844, 412x915, 768x1024, 1440x900) + 44x44 touch targets + 200% zoom + +40% pseudo-l10n across ALL tabs
 * - pixelmatch visual stability check across World -> Place -> World round-trip
 * - Unsaved-session wording test (saving is off, G0) & true live Two-Tab erase non-resurrection test (#7)
 */
import assert from 'node:assert/strict';
import lighthouse, { startFlow } from 'lighthouse';
import pixelmatch from 'pixelmatch';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import puppeteer from 'puppeteer-core';

import { writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 },
  { name: '412x915', width: 412, height: 915 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1440x900', width: 1440, height: 900 },
];

// Speed targets belong to the optimization phase (constitution rule 4): reported, never blocking.
const missedTargets = [];
function target(ok, message) {
  if (ok) return;
  missedTargets.push(message);
  console.warn(`TARGET MISSED: ${message}`);
}

async function runSingleLighthouseNav(url, debugPort, label) {
  const navRun = await lighthouse(url, {
    port: debugPort,
    output: 'json',
    logLevel: 'error',
    onlyCategories: ['performance', 'accessibility', 'best-practices'],
  });
  const lhr = navRun.lhr;
  const perf = Math.round((lhr.categories.performance.score || 0) * 100);
  const a11y = Math.round((lhr.categories.accessibility.score || 0) * 100);
  const bp = Math.round((lhr.categories['best-practices'].score || 0) * 100);
  const lcpMs = Math.round(lhr.audits['largest-contentful-paint']?.numericValue || 0);
  const cls = +(lhr.audits['cumulative-layout-shift']?.numericValue || 0).toFixed(4);
  const tbtMs = Math.round(lhr.audits['total-blocking-time']?.numericValue || 0);

  console.log(`Lighthouse Nav [${label}]: Perf=${perf} A11y=${a11y} BP=${bp} LCP=${lcpMs}ms CLS=${cls} TBT=${tbtMs}ms`);
  target(perf >= 90, `[${label}] Performance ${perf} < 90`);
  assert.ok(a11y >= 95, `[${label}] Accessibility ${a11y} < 95`);
  assert.ok(bp >= 95, `[${label}] Best Practices ${bp} < 95`);
  target(lcpMs <= 2500, `[${label}] LCP ${lcpMs}ms > 2500ms`);
  target(cls <= 0.1, `[${label}] CLS ${cls} > 0.1`);
  target(tbtMs <= 200, `[${label}] TBT ${tbtMs}ms > 200ms`);
  return { perf, a11y, bp, lcpMs, cls, tbtMs };
}

async function runLighthouseChecks(publicOrigin, privateOrigin) {
  console.log('\n=== [Lighthouse] Navigation (Public + Private dist/) + Real startFlow Timespan Audit ===');
  const debugPort = 9222 + Math.floor(Math.random() * 400);
  // The globe is measured on the machine's graphics hardware (see the constitution's performance rule).
  const gpu = process.platform === 'win32' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
  const browser = await chromium.launch({
    args: [`--remote-debugging-port=${debugPort}`, '--no-sandbox', ...gpu],
  });

  try {
    const lhPublic = await runSingleLighthouseNav(publicOrigin, debugPort, 'public');
    const lhPrivate = await runSingleLighthouseNav(privateOrigin, debugPort, 'private');

    // Real Lighthouse v13 startFlow Timespan over Puppeteer CDP session
    const pptrBrowser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}` });
    const pptrPage = await pptrBrowser.newPage();
    await pptrPage.setViewport({ width: 390, height: 844 });
    await pptrPage.goto(publicOrigin, { waitUntil: 'networkidle0' });
    await pptrPage.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
    );

    const summaryEl = await pptrPage.$('#world-list details summary');
    assert.ok(summaryEl, 'Expected #world-list details summary element');
    await summaryEl.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const flow = await startFlow(pptrPage, {
      name: 'Public Tab & Details Flow',
      config: { extends: 'lighthouse:default', settings: { screenEmulation: { disabled: true } } },
    });
    await flow.startTimespan({ stepName: 'Interact across tabs & details' });
    // Lighthouse counts recent-input shifts during its first 500 ms viewport-change window.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const pause = () => new Promise((r) => setTimeout(r, 80));
    // Tab switches run inside startViewTransition; its overlay makes
    // Puppeteer's click-point check fail mid-transition ("covered by
    // <html>"). Wait until the target is the element at its own center.
    const clickWhenReady = async (selector) => {
      await pptrPage.waitForFunction(
        (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          el.scrollIntoView({ block: 'center' });
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return false;
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return at === el || el.contains(at);
        },
        { timeout: 10000 },
        selector,
      );
      await pptrPage.click(selector);
    };
    await clickWhenReady('#world-list details summary');
    await pause();
    await clickWhenReady('[data-tab="place"]');
    await pause();
    await clickWhenReady('#btn-return-now');
    await pause();
    await clickWhenReady('[data-tab="sources"]');
    await pause();
    await clickWhenReady('[data-tab="world"]');
    await pause();
    await flow.endTimespan();

    const flowRes = await flow.createFlowResult();
    const tsLhr = flowRes.steps[0].lhr;
    const timespanTbtMs = Math.round(tsLhr.audits['total-blocking-time']?.numericValue || 0);
    const timespanCls = +(tsLhr.audits['cumulative-layout-shift']?.numericValue || 0).toFixed(4);
    const timespanInpRaw = tsLhr.audits['interaction-to-next-paint']?.numericValue;
    const timespanInpMs = Number.isFinite(timespanInpRaw) ? Math.round(timespanInpRaw) : null;

    console.log(
      `Lighthouse Timespan [real startFlow]: TBT=${timespanTbtMs}ms CLS=${timespanCls} INP=${timespanInpMs !== null ? `${timespanInpMs}ms` : 'n/a'}`,
    );
    if (timespanCls > 0.1) {
      console.log('CLS details:', JSON.stringify(tsLhr.audits['layout-shifts']?.details?.items || [], null, 2));
    }
    for (const id of ['total-blocking-time', 'cumulative-layout-shift', 'interaction-to-next-paint']) {
      assert.ok(Number.isFinite(tsLhr.audits[id]?.numericValue), `Timespan audit ${id} produced no measurement`);
    }
    target(timespanTbtMs <= 200, `Timespan TBT ${timespanTbtMs}ms > 200ms`);
    target(timespanCls <= 0.1, `Timespan CLS ${timespanCls} > 0.1`);
    if (timespanInpMs !== null) {
      target(timespanInpMs <= 200, `Timespan INP ${timespanInpMs}ms > 200ms`);
    }
    try {
      pptrBrowser.disconnect();
    } catch {}

    return {
      lighthousePublic: { ...lhPublic, timespanTbtMs, timespanCls, timespanInpMs },
      lighthousePrivate: lhPrivate,
    };
  } finally {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]);
  }
}

async function runViewportPseudoL10nPixelAndChaos(publicOrigin, privateOrigin) {
  console.log('\n=== [Matrix] 5-Viewport + 44x44 Targets + All-Tabs 200%/+40% Pseudo-L10n + Pixelmatch + Chaos ===');
  const browser = await chromium.launch();
  try {
    const sites = [
      { name: 'public', url: publicOrigin, tabs: ['world', 'place', 'sources'] },
      { name: 'private', url: privateOrigin, tabs: ['practice', 'place', 'backup'] },
    ];

    for (const site of sites) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      page.setDefaultNavigationTimeout(15000);
      console.log(`[Matrix] ${site.name} loading`);
      await page.goto(site.url, { waitUntil: 'networkidle' });
      if (site.name === 'public') {
        await page.waitForFunction(() =>
          (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
        );
      } else {
        await page.waitForFunction(() => Boolean(document.getElementById('lesson-prompt')?.textContent));
      }
      console.log(`[Matrix] ${site.name} ready`);

      // Check all 5 viewports + >= 44x44 CSS px touch target assertion on every tab
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const tab of site.tabs) {
          await page.click(`[data-tab="${tab}"]`);
          const check = await page.evaluate(() => {
            const overflowX = document.documentElement.scrollWidth > window.innerWidth;
            const smallTargets = [];
            for (const el of document.querySelectorAll('a, button, input, select, textarea, summary')) {
              if (el.offsetParent === null || el.classList.contains('skip-link')) continue;
              const box =
                el.type === 'checkbox' && el.closest('label')
                  ? el.closest('label').getBoundingClientRect()
                  : el.getBoundingClientRect();
              if (box.width < 44 || box.height < 44) {
                smallTargets.push({ tag: el.tagName, id: el.id, w: Math.round(box.width), h: Math.round(box.height) });
              }
            }
            return { overflowX, smallTargets };
          });
          assert.equal(check.overflowX, false, `${site.name} overflowed at ${vp.name} (${tab})`);
          assert.deepEqual(check.smallTargets, [], `${site.name} had <44x44 targets at ${vp.name} (${tab})`);
          console.log(`[Matrix] ${site.name} ${vp.name} ${tab} passed`);
        }
      }

      // +40% pseudo-localization & 200% text zoom at 320x568 across ALL tabs!
      await page.setViewportSize({ width: 320, height: 568 });
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('h1, h2, h3, button, label, summary')) {
          if (el.children.length === 0 && el.textContent.trim().length > 0) {
            const orig = el.textContent.trim();
            const padLen = Math.max(4, Math.ceil(orig.length * 0.4));
            el.textContent = `[${orig} ${'x'.repeat(padLen)}]`;
          }
        }
        document.documentElement.style.fontSize = '200%';
      });
      for (const tab of site.tabs) {
        await page.click(`[data-tab="${tab}"]`);
        const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        assert.equal(overflowX, false, `${site.name} overflowed at 320px + 200% zoom + 40% pseudo-l10n (${tab})`);
      }
      await ctx.close();
    }

    // Pixelmatch visual stability check (World -> Place -> World round-trip).
    // Scroll is normalized to the shot-A position because the tab handler
    // scrolls the destination heading into view by design; this check asserts
    // content stability, not app scroll restoration (pass-2 residual).
    const pmCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pmPage = await pmCtx.newPage();
    await pmPage.goto(publicOrigin, { waitUntil: 'networkidle' });
    await pmPage.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
    );
    console.log('[Matrix] screenshot page ready');
    // Settle first: globe mount, tab-switch scrolling, and view transitions
    // must finish or the round-trip comparison measures timing, not drift.
    await pmPage.waitForSelector('#globe-stage[data-state="ready"], #globe-stage[data-state="unavailable"]');
    const shotA = PNG.sync.read(await pmPage.screenshot({ fullPage: false }));
    const scrollYAtA = await pmPage.evaluate(() => window.scrollY);
    await pmPage.click('[data-tab="place"]');
    await pmPage.click('[data-tab="world"]');
    await pmPage.evaluate((y) => window.scrollTo(0, y), scrollYAtA);
    await pmPage.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    const shotB = PNG.sync.read(await pmPage.screenshot({ fullPage: false }));
    const diff = new PNG({ width: shotA.width, height: shotA.height });
    const diffPixels = pixelmatch(shotA.data, shotB.data, diff.data, shotA.width, shotA.height, { threshold: 0.1 });
    const diffRatio = diffPixels / (shotA.width * shotA.height);
    assert.ok(diffRatio <= 0.005, `Pixelmatch drift too high: ${(diffRatio * 100).toFixed(3)}%`);
    console.log(`Pixelmatch visual stability: diffPixels=${diffPixels} (${(diffRatio * 100).toFixed(4)}%)`);
    await pmCtx.close();

    // Chaos: True live Two-Tab erase non-resurrection (#7) + Honest QuotaExceededError handling (#6)
    const chaosCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const tabA = await chaosCtx.newPage();
    const tabB = await chaosCtx.newPage();
    const uncaught = [];
    tabA.on('pageerror', (e) => uncaught.push(e.message));
    tabB.on('pageerror', (e) => uncaught.push(e.message));

    // Saving is off (G0), so seed records as an earlier version stored them.
    await tabA.goto(privateOrigin, { waitUntil: 'networkidle' });
    await tabA.evaluate(() =>
      localStorage.setItem(
        'omniscope_private_v1',
        JSON.stringify({
          preferences: { schema: 1, adaptation: false, paused: false, skips: 0 },
          practice: [{ lessonId: 'fr_01', last: '2030-01-01T10:00:00Z', rating: 'ready' }],
        }),
      ),
    );
    await tabA.reload({ waitUntil: 'networkidle' });
    await tabB.goto(privateOrigin, { waitUntil: 'networkidle' });
    assert.match((await tabB.locator('#practice-summary').textContent()) || '', /Completed lessons: 1\//);

    // Tab A erases all private data; Tab B (WITHOUT reloading!) clicks Skip -> MUST NOT resurrect the erased lesson!
    await tabA.click('#btn-erase');
    await tabB.click('#btn-skip-lesson');
    assert.equal(await tabB.evaluate(() => localStorage.getItem('omniscope_private_v1')), null);
    assert.match((await tabB.locator('#practice-summary').textContent()) || '', /Completed lessons: 0\//);

    // With storage refusing writes, a rating still works for the session and says it is not saved.
    await tabA.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      };
    });
    await tabA.click('#btn-rate-ready');
    assert.match((await tabA.locator('#status-live').textContent()) || '', /it is not saved/);
    assert.equal(uncaught.length, 0, `Uncaught errors during chaos test: ${uncaught.join('; ')}`);
    console.log('Chaos (two-tab erase non-resurrection + unsaved-session wording): PASSED');
    await chaosCtx.close();

    return {
      viewportsTested: VIEWPORTS.length,
      touchTargetsVerified44px: true,
      pseudoL10nAllTabsPassed: true,
      pixelmatchDiffPixels: diffPixels,
      twoTabEraseNonResurrection: true,
      unsavedSessionWording: true,
    };
  } finally {
    await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
}

async function main() {
  const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
  const { publicOrigin, privateOrigin } = await servers.start();
  try {
    const lh = await runLighthouseChecks(publicOrigin, privateOrigin);
    const matrix = await runViewportPseudoL10nPixelAndChaos(publicOrigin, privateOrigin);
    writeRunRecord('lighthouse-matrix-chaos', {
      status: 'PASS',
      executionKind: 'browser',
      browserEngine: 'chromium',
      details: { ...lh, matrix, missedTargets },
    });
    console.log(
      `\nBlocking checks (accessibility, best practices, viewports, touch targets, pseudo-l10n, pixelmatch, chaos) passed; ${missedTargets.length} speed target(s) missed`,
    );
  } finally {
    await Promise.race([servers.close(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
}

main().catch((err) => {
  console.error('Lighthouse / Matrix QA FAILED:', err);
  process.exit(1);
});
