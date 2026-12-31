// H8: the modernised components (inline icons, layered/nested CSS, container
// queries, view transitions) stay accessible: axe-clean, keyboard-reachable,
// at least 44px, and with no request leaving the origin for an icon.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const AXE_SOURCE = readFileSync(resolve(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { publicOrigin, privateOrigin } = await servers.start();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function axe(page, label) {
  await page.evaluate(AXE_SOURCE);
  const results = await page.evaluate(async () =>
    window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    }),
  );
  assert.equal(results.violations.length, 0, `${label}: ${JSON.stringify(results.violations.map((v) => v.id))}`);
}

// Each named button carries the named inline icon, decorative and unfocusable.
async function checkIcons(page, expected, label) {
  for (const [selector, icon] of Object.entries(expected)) {
    const button = page.locator(selector).first();
    const svg = button.locator(`svg[data-icon="${icon}"]`);
    assert.equal(await svg.count(), 1, `${label}: ${selector} has no inline ${icon} icon`);
    assert.equal(await svg.getAttribute('aria-hidden'), 'true', `${label}: ${selector} icon not aria-hidden`);
    assert.equal(await svg.getAttribute('focusable'), 'false', `${label}: ${selector} icon is focusable`);
    assert.ok((await svg.locator(':scope > *').count()) >= 1, `${label}: ${selector} icon has no shapes`);
    const box = await button.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, `${label}: ${selector} target under 44px`);
    assert.ok(
      ((await button.innerText()) || (await button.getAttribute('aria-label')) || '').trim(),
      `${label}: ${selector} has no accessible name`,
    );
  }
}

async function checkCss(page, origin, label) {
  // The private page forbids fetch itself, so read the stylesheet over the test's request context.
  const css = await (await page.request.get(`${origin}/styles.css`)).text();
  for (const feature of ['@layer', '@container', '@view-transition']) {
    assert.ok(css.includes(feature), `${label}: styles.css has no ${feature}`);
  }
  assert.match(css, /&/, `${label}: styles.css uses no nesting`);
}

// Tab (or Shift+Tab from the end) until a bottom-nav button holds focus, then
// activate it with the keyboard and see its view appear.
async function keyboardToTab(page, tab, viewSelector) {
  await page.locator('[data-tab="world"], [data-tab="practice"]').first().focus();
  for (let i = 0; i < 80 && (await page.evaluate(() => document.activeElement?.dataset?.tab)) !== tab; i++) {
    await page.keyboard.press('Tab');
  }
  assert.equal(
    await page.evaluate(() => document.activeElement?.dataset?.tab),
    tab,
    `keyboard never reached ${tab} tab`,
  );
  await page.keyboard.press('Enter');
  await page.locator(viewSelector).waitFor({ state: 'visible' });
}

try {
  // ---- Public ----
  const pubCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pub = await pubCtx.newPage();
  const pubRequests = [];
  pub.on('request', (r) => pubRequests.push(r.url()));
  await pub.addInitScript(() => {
    window.__vt = 0;
    const original = document.startViewTransition?.bind(document);
    if (original) {
      document.startViewTransition = (callback) => {
        window.__vt++;
        return original(callback);
      };
    }
  });
  await pub.goto(publicOrigin);
  await pub.locator('#world-list .card').first().waitFor();
  await pub.waitForFunction(() =>
    (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
  );
  await checkIcons(
    pub,
    {
      '#btn-refresh': 'refresh-cw',
      '#btn-export-bundle': 'download',
      '#btn-zoom-in': 'plus',
      '#btn-zoom-out': 'minus',
      '#btn-whole-world': 'earth',
      '[data-tab="world"]': 'globe',
      '[data-tab="place"]': 'map-pin',
      '[data-tab="sources"]': 'library',
    },
    'public',
  );
  const showOnGlobe = pub.locator('.show-on-globe svg[data-icon="map-pin"]');
  assert.ok((await showOnGlobe.count()) >= 1, 'public: card Show-on-globe button has no inline map-pin icon');
  await checkCss(pub, publicOrigin, 'public');
  await axe(pub, 'public world');

  const cardPadding = (page) =>
    page.evaluate(() => Number.parseFloat(getComputedStyle(document.querySelector('.card')).paddingLeft));
  const narrowPadding = await cardPadding(pub);
  await pub.setViewportSize({ width: 1440, height: 900 });
  const widePadding = await cardPadding(pub);
  assert.ok(
    widePadding > narrowPadding,
    `public: container query does not change card padding (${narrowPadding} -> ${widePadding})`,
  );
  await pub.setViewportSize({ width: 390, height: 844 });

  await keyboardToTab(pub, 'place', '#view-place');
  assert.ok((await pub.evaluate(() => window.__vt)) >= 1, 'public: tab switch used no view transition');
  await axe(pub, 'public place');
  await keyboardToTab(pub, 'sources', '#view-sources');
  await axe(pub, 'public sources');
  assert.deepEqual(
    pubRequests.filter((u) => !u.startsWith(publicOrigin)),
    [],
    'public: a request left the origin (icons must be inline)',
  );
  await pubCtx.close();

  // ---- Private ----
  const privCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const priv = await privCtx.newPage();
  const privRequests = [];
  priv.on('request', (r) => privRequests.push(r.url()));
  await priv.goto(privateOrigin);
  await priv.locator('#lesson-prompt').waitFor();
  await priv.waitForFunction(() => Boolean(document.getElementById('lesson-prompt')?.textContent));
  await checkIcons(
    priv,
    {
      '#btn-undo': 'undo-2',
      '[data-tab="practice"]': 'graduation-cap',
      '[data-tab="place"]': 'map-pin',
      '[data-tab="backup"]': 'lock',
    },
    'private',
  );
  await checkCss(priv, privateOrigin, 'private');
  await axe(priv, 'private practice');
  const privNarrow = await cardPadding(priv);
  await priv.setViewportSize({ width: 1440, height: 900 });
  const privWide = await cardPadding(priv);
  assert.ok(
    privWide > privNarrow,
    `private: container query does not change card padding (${privNarrow} -> ${privWide})`,
  );
  await priv.setViewportSize({ width: 390, height: 844 });
  await keyboardToTab(priv, 'backup', '#view-backup');
  await axe(priv, 'private backup');
  assert.deepEqual(
    privRequests.filter((u) => !u.startsWith(privateOrigin)),
    [],
    'private: a request left the origin (icons must be inline)',
  );
  await privCtx.close();
  console.log('UI modernization (H8): icons, layers, container queries, view transitions, axe and keyboard all pass.');
} finally {
  await browser.close();
  await servers.close();
}
writeRunRecord('ui-modernization', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: {},
});
