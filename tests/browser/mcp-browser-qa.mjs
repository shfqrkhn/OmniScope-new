/**
 * Autonomous Multi-Engine Browser QA Suite for OmniScope MCP (OS-1.0-rc8).
 * Serves the ACTUAL built dist/public-site & dist/private-site (with their real _headers files!)
 * across headless Chromium AND WebKit with axe-core WCAG 2.2 AA auditing, true offline SW reload,
 * two-profile outbound privacy proof, Public -> Private verified snapshot handoff + forged-clock
 * & replay rejection (#1), partial epoch-advance durability (#2), export-cleared-on-hold &
 * slow-tab suspension preservation (#8, #9), and P6 encrypted backup/restore.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';

import { packGeneration } from '../../publisher/pack.mjs';
import { compareOutboundTraffic } from '../../src/privacy/isolation-policy.mjs';
import { encryptPrivateExport } from '../../src/private/crypto-backup.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const AXE_SOURCE = readFileSync(resolve(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');

async function runAxeAudit(page, label) {
  // evaluate, not a script tag: Trusted Types refuses string script text.
  await page.evaluate(AXE_SOURCE);
  const results = await page.evaluate(async () => {
    return window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
  });
  assert.equal(
    results.violations.length,
    0,
    `axe-core violations on ${label}:\n${JSON.stringify(
      results.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })),
      null,
      2,
    )}`,
  );
  return { label, passes: results.passes.length, violations: 0 };
}

// Trusted Types: assigning a plain string to an HTML sink must throw.
async function assertStringSinkThrows(page, label) {
  const result = await page.evaluate(() => {
    try {
      document.createElement('div').innerHTML = '<b>x</b>';
      return 'allowed';
    } catch {
      return 'threw';
    }
  });
  assert.equal(result, 'threw', `${label}: string innerHTML sink was allowed`);
}

// GitHub Pages does not serve _headers or vercel.json: serves dist/public-site under /OmniScope-new/
// with Content-Type and Pages-like Cache-Control only (no CSP or Referrer-Policy HTTP headers).
async function startPagesLikeSubpathServer() {
  const pubRoot = resolve(ROOT, 'dist/public-site');
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
  };
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    if (!urlPath.startsWith('/OmniScope-new/')) {
      res.writeHead(404).end();
      return;
    }
    const rel = urlPath.slice('/OmniScope-new/'.length) || 'index.html';
    const filePath = resolve(pubRoot, rel.endsWith('/') ? rel + 'index.html' : rel);
    if (!filePath.startsWith(pubRoot + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = readFileSync(filePath);
      res.writeHead(200, {
        'Content-Type': mime[extname(filePath)] || 'application/octet-stream',
        'Cache-Control': 'max-age=600',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  const origin = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
  return { server, base: `${origin}/OmniScope-new/` };
}

async function runEngineSuite(engineName, browserType, viewport, { publicOrigin, privateOrigin, tmpDir }) {
  console.log(`\n=== [${engineName}] Starting MCP QA against dist/ (${viewport.width}x${viewport.height}) ===`);
  const browser = await browserType.launch();
  const report = { engine: engineName, viewport, checks: [] };

  try {
    // 1. Public origin (dist/public-site with _headers): verify CSP header, Ed25519, axe-core, export
    const pubAxeCtx = await browser.newContext({ viewport, bypassCSP: true });
    const pubAxePage = await pubAxeCtx.newPage();
    await pubAxePage.goto(publicOrigin, { waitUntil: 'networkidle' });
    await pubAxePage.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
    );
    await pubAxePage.locator('#world-list details summary').first().click();
    // P2: fixture forecast window (20:00-08:00) has not started at the 12:00 fixture clock.
    assert.match(await pubAxePage.locator('#forecast-list').innerText(), /No current forecasts\./);
    report.checks.push(await runAxeAudit(pubAxePage, `${engineName}-public-world`));
    await pubAxePage.click('[data-tab="place"]');
    await pubAxePage.locator('#view-place').waitFor({ state: 'visible' });
    assert.match(await pubAxePage.locator('#place-forecast-list').innerText(), /No current forecasts for this place\./);
    report.checks.push(await runAxeAudit(pubAxePage, `${engineName}-public-place`));
    await pubAxePage.click('[data-tab="sources"]');
    await pubAxePage.locator('#view-sources').waitFor({ state: 'visible' });
    report.checks.push(await runAxeAudit(pubAxePage, `${engineName}-public-sources`));
    await pubAxeCtx.close();

    // Strict CSP Public context
    const pubCtx = await browser.newContext({ viewport, acceptDownloads: true });
    const pubPage = await pubCtx.newPage();
    const pubErrors = [];
    pubPage.on('pageerror', (e) => pubErrors.push(e.message));
    pubPage.on('console', (m) => {
      if (m.type() === 'error') pubErrors.push(m.text());
    });

    const workerData = pubCtx.waitForEvent('requestfinished', {
      predicate: (r) => r.url().endsWith('/globe/countries.json'),
    });
    const pubRes = await pubPage.goto(publicOrigin, { waitUntil: 'networkidle' });
    const pubCsp = pubRes?.headers()['content-security-policy'] || '';
    assert.match(pubCsp, /frame-ancestors 'none'/, `[${engineName}] Public _headers CSP missing frame-ancestors`);
    assert.match(pubCsp, /default-src 'none'/, `[${engineName}] Public _headers CSP missing default-src 'none'`);
    await pubPage.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
    );
    assert.equal(pubErrors.length, 0, `[${engineName}] Public console/page errors: ${pubErrors.join('; ')}`);

    // The renderer and its worker start with enforcement on.
    await pubPage.waitForSelector('#globe-map canvas');
    await workerData;
    assert.equal(pubErrors.length, 0, `[${engineName}] Public errors after globe start: ${pubErrors.join('; ')}`);
    await assertStringSinkThrows(pubPage, `[${engineName}] public`);
    pubErrors.length = 0; // the refused sink above is logged by the browser

    await pubPage.setViewportSize({ width: 320, height: 640 });
    const pubOverflow = await pubPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(pubOverflow, false, `[${engineName}] Public horizontal overflow at 320px`);
    await pubPage.setViewportSize(viewport);

    const [dlSnapshot] = await Promise.all([pubPage.waitForEvent('download'), pubPage.click('#btn-export-bundle')]);
    const snapshotPath = join(tmpDir, `${engineName}-snapshot.json`);
    await dlSnapshot.saveAs(snapshotPath);
    const snapshotBytes = readFileSync(snapshotPath, 'utf8');
    assert.ok(snapshotBytes.includes('authorityRaw'), `[${engineName}] Exported snapshot missing authorityRaw`);
    assert.equal(
      snapshotBytes.includes('fixtureClock'),
      false,
      `[${engineName}] Exported snapshot should not embed fixtureClock`,
    );
    report.checks.push({ label: `${engineName}-public-export-snapshot`, ok: true });

    if (engineName === 'chromium') {
      await pubPage.evaluate(async () => {
        if ('serviceWorker' in navigator) {
          await navigator.serviceWorker.ready;
          if (!navigator.serviceWorker.controller) {
            await new Promise((r) => {
              navigator.serviceWorker.addEventListener('controllerchange', r, { once: true });
              setTimeout(r, 1500);
            });
          }
        }
      });
      await pubCtx.setOffline(true);
      await pubPage.reload({ waitUntil: 'domcontentloaded' });
      await pubPage.waitForFunction(
        () => (document.getElementById('status-live')?.textContent || '').includes('Offline dated snapshot'),
        { timeout: 6000 },
      );
      const offlineCardCount = await pubPage.locator('#world-list .card').count();
      assert.ok(offlineCardCount >= 1, 'Expected cached cards during true offline reload');
      await pubCtx.setOffline(false);
      report.checks.push({ label: `${engineName}-public-offline-sw-reload`, ok: true, offlineCardCount });

      // GitHub Pages simulation on subpath /OmniScope-new/ (NO HTTP CSP or Referrer-Policy headers):
      // meta CSP must enforce Trusted Types + connect-src, createScriptURL must allow subpath SW & globe worker,
      // and SW must register and serve offline reload from subpath scope.
      const pagesSrv = await startPagesLikeSubpathServer();
      try {
        const subCtx = await browser.newContext({ viewport });
        const canaryHits = [];
        await subCtx.route('**/*', (route) => {
          const u = route.request().url();
          if (u.includes('canary.invalid')) canaryHits.push(u);
          return route.continue();
        });
        const subPage = await subCtx.newPage();
        const subPageErrors = [];
        const subConsoleErrors = [];
        subPage.on('pageerror', (e) => subPageErrors.push(e.message));
        subPage.on('console', (msg) => {
          if (msg.type() === 'error') subConsoleErrors.push(msg.text());
        });

        const subRes = await subPage.goto(pagesSrv.base, { waitUntil: 'networkidle' });
        assert.ok(subRes, 'subpath page response received');
        assert.equal(
          subRes.headers()['content-security-policy'],
          undefined,
          'test must run without HTTP CSP header (GitHub Pages profile)',
        );
        assert.equal(
          subRes.headers()['referrer-policy'],
          undefined,
          'test must run without HTTP Referrer-Policy header',
        );
        assert.ok(
          (await subPage.locator('meta[http-equiv="Content-Security-Policy"]').count()) === 1,
          'meta CSP element present on public shell',
        );
        assert.equal(
          await subPage.locator('#fixture-notice').isVisible(),
          true,
          'persistent fixture safety notice visible',
        );
        assert.match(await subPage.locator('#fixture-notice').innerText(), /Synthetic fixture.*not live/is);

        await subPage.waitForFunction(() =>
          (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
        );
        assert.equal(
          await subPage.locator('#btn-export-bundle').isDisabled(),
          false,
          'export enabled once packet verified',
        );
        assert.deepEqual(subPageErrors, [], `subpath boot pageerrors: ${subPageErrors.join('; ')}`);
        assert.deepEqual(subConsoleErrors, [], `subpath boot console errors: ${subConsoleErrors.join('; ')}`);

        // Trusted Types enforced by meta CSP alone: string HTML sink and unlisted script URL refused.
        await assertStringSinkThrows(subPage, 'pages-subpath-meta-csp');
        const badScriptResult = await subPage.evaluate(() => {
          try {
            const s = document.createElement('script');
            s.src = 'https://canary.invalid/evil.js';
            return 'allowed';
          } catch {
            return 'threw';
          }
        });
        assert.equal(badScriptResult, 'threw', 'unlisted script.src blocked by TT policy');
        const badSwResult = await subPage.evaluate(async () => {
          try {
            await navigator.serviceWorker.register('not-allowlisted-sw.js');
            return 'allowed';
          } catch {
            return 'rejected';
          }
        });
        assert.equal(badSwResult, 'rejected', 'unlisted SW registration rejected by TT policy');
        subConsoleErrors.length = 0; // refused sinks log CSP/TT console errors by design

        // F2: allowlisted relative 'sw.js' must register from /OmniScope-new/sw.js under meta TT and control subpath offline reload.
        const swScope = await subPage.evaluate(async () => {
          const reg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((_, rej) => setTimeout(() => rej(new Error('SW ready timeout under meta TT')), 10000)),
          ]);
          return reg.scope;
        });
        assert.equal(swScope, pagesSrv.base, 'service worker registered from subpath /OmniScope-new/ scope');
        await subPage.evaluate(async () => {
          if (!navigator.serviceWorker.controller) {
            await new Promise((r) => {
              navigator.serviceWorker.addEventListener('controllerchange', r, { once: true });
              setTimeout(r, 2000);
            });
          }
        });
        await subCtx.setOffline(true);
        await subPage.reload({ waitUntil: 'domcontentloaded' });
        await subPage.waitForFunction(
          () => (document.getElementById('status-live')?.textContent || '').includes('Offline dated snapshot'),
          { timeout: 8000 },
        );
        assert.ok((await subPage.locator('#world-list .card').count()) >= 1, 'offline cards rendered on subpath');
        await subCtx.setOffline(false);
        await subPage.goto(pagesSrv.base, { waitUntil: 'networkidle' });
        await subPage.waitForFunction(() =>
          (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
        );

        // connect-src 'self' from meta CSP blocks cross-origin canary fetch before any network dispatch.
        const canaryResult = await subPage.evaluate(async () => {
          try {
            await fetch('https://canary.invalid/leak?area=secret');
            return 'allowed';
          } catch {
            return 'rejected';
          }
        });
        assert.equal(canaryResult, 'rejected', 'cross-origin fetch rejected under meta connect-src');
        assert.equal(canaryHits.length, 0, 'zero cross-origin canary requests dispatched to network');
        subConsoleErrors.length = 0;

        // Globe worker URL resolution and loading must succeed under meta CSP TT on subpath.
        const subCountriesPromise = subPage.waitForRequest((r) => r.url().endsWith('/globe/countries.json'), {
          timeout: 20000,
        });
        await subPage.waitForSelector('#globe-map canvas', { timeout: 20000 });
        await subCountriesPromise;
        await subPage.waitForFunction(
          () => ['ready', 'unavailable'].includes(document.getElementById('globe-stage')?.dataset.state || ''),
          { timeout: 15000 },
        );
        const subStageReady =
          (await subPage.evaluate(() => document.getElementById('globe-stage')?.dataset.state)) === 'ready';
        for (const bid of ['#btn-zoom-in', '#btn-zoom-out', '#btn-whole-world']) {
          assert.equal(
            await subPage.locator(bid).isDisabled(),
            !subStageReady,
            `${bid} disabled state matches globe readiness`,
          );
        }
        assert.deepEqual(subPageErrors, [], `subpath pageerrors after globe start: ${subPageErrors.join('; ')}`);
        assert.deepEqual(
          subConsoleErrors,
          [],
          `subpath console errors after globe start: ${subConsoleErrors.join('; ')}`,
        );
        assert.equal(await subPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);

        const subAxeCtx = await browser.newContext({ viewport, bypassCSP: true });
        try {
          const subAxePage = await subAxeCtx.newPage();
          await subAxePage.goto(pagesSrv.base, { waitUntil: 'networkidle' });
          await subAxePage.waitForFunction(() =>
            (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
          );
          report.checks.push(await runAxeAudit(subAxePage, `${engineName}-pages-subpath-fixture-notice-axe`));
        } finally {
          await subAxeCtx.close();
        }

        await subCtx.close();
        report.checks.push({ label: `${engineName}-pages-subpath-meta-csp-tt-sw-offline`, ok: true });
      } finally {
        await new Promise((r) => pagesSrv.server.close(r));
      }
    }
    await pubCtx.close();

    // 2a. Private origin WCAG 2.2 AA axe-core audit (bypassCSP strictly in this audit-only context)
    const privAxeCtx = await browser.newContext({ viewport, bypassCSP: true });
    const privAxePage = await privAxeCtx.newPage();
    await privAxePage.goto(privateOrigin, { waitUntil: 'networkidle' });
    await privAxePage.waitForFunction(() => Boolean(document.getElementById('lesson-prompt')?.textContent));
    report.checks.push(await runAxeAudit(privAxePage, `${engineName}-private-practice`));
    await privAxePage.click('[data-tab="place"]');
    await privAxePage.locator('#view-place').waitFor({ state: 'visible' });
    report.checks.push(await runAxeAudit(privAxePage, `${engineName}-private-place`));
    await privAxePage.click('[data-tab="backup"]');
    await privAxePage.locator('#view-backup').waitFor({ state: 'visible' });
    report.checks.push(await runAxeAudit(privAxePage, `${engineName}-private-backup`));
    await privAxeCtx.close();

    // 2b. Private origin STRICT CSP (dist/private-site with _headers)
    const privCtx = await browser.newContext({ viewport, acceptDownloads: true });
    const privPage = await privCtx.newPage();
    const privErrors = [];
    const postBootRequests = [];
    let booted = false;
    privPage.on('pageerror', (e) => privErrors.push(e.message));
    privPage.on('console', (m) => {
      if (m.type() === 'error') privErrors.push(m.text());
    });
    privPage.on('request', (req) => {
      if (booted && !req.url().startsWith('blob:') && !req.url().startsWith('data:')) {
        postBootRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    const privRes = await privPage.goto(privateOrigin, { waitUntil: 'networkidle' });
    const privCsp = privRes?.headers()['content-security-policy'] || '';
    assert.match(privCsp, /connect-src 'none'/, `[${engineName}] Private _headers missing connect-src 'none'`);
    await privPage.waitForFunction(() => Boolean(document.getElementById('lesson-prompt')?.textContent));
    booted = true;
    assert.equal(privErrors.length, 0, `[${engineName}] Private boot errors: ${privErrors.join('; ')}`);
    await assertStringSinkThrows(privPage, `[${engineName}] private`);
    privErrors.length = 0; // the refused sink above is logged by the browser

    // Positive CSP proof: inline script injection MUST be blocked
    try {
      await privPage.addScriptTag({ content: 'window.__cspBypassCheck = 1;' });
    } catch {
      // Expected CSP rejection
    }
    assert.equal(await privPage.evaluate(() => window.__cspBypassCheck === 1), false);
    report.checks.push({ label: `${engineName}-private-csp-blocks-inline-script`, ok: true });

    await privPage.setViewportSize({ width: 320, height: 640 });
    assert.equal(await privPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await privPage.setViewportSize(viewport);

    // Practice French + zero draft retention + adaptation + 2-skip pause
    await privPage.click('[data-tab="practice"]');
    assert.equal(await privPage.locator('#lesson-select option').count(), 12);
    await privPage.fill('#draft-input', 'PRIVATE_DRAFT_DO_NOT_SAVE_42');
    await privPage.click('#btn-reveal');
    assert.equal(await privPage.locator('#model-box').isVisible(), true);
    await privPage.click('#btn-rate-ready');
    // G0: nothing private is written until the P5 real-device audit passes.
    const stored = () => privPage.evaluate(() => localStorage.getItem('omniscope_private_v1'));
    const summary = () => privPage.locator('#practice-summary').innerText();
    assert.equal(await stored(), null, 'Rating a lesson must not write private state');
    assert.match(await summary(), /1\/12/);
    assert.equal(await privPage.locator('#saving-off').isVisible(), true);
    await privPage.check('#chk-adaptation');
    await privPage.click('#btn-skip-lesson');
    await privPage.click('#btn-skip-lesson');
    assert.equal(await privPage.locator('#pause-banner').isVisible(), true);

    // Snapshot handoff + tamper reject + Finding #1 (forged fixtureClock & replay floor rejection)
    await privPage.click('[data-tab="place"]');
    await privPage.selectOption('#saved-area-select', 'CA');
    await privPage.setInputFiles('#snapshot-file', snapshotPath);
    await privPage.waitForFunction(() =>
      (document.getElementById('snapshot-status')?.textContent || '').includes('Verified imported snapshot'),
    );
    assert.ok((await privPage.locator('#private-place-list .card').count()) >= 1);

    // qqz A-L1: a successful import persists the raw snapshot pair so the
    // NEXT import can enforce cross-generation chain continuity locally.
    const priorRawStored = await privPage.evaluate(() =>
      globalThis.localStorage?.getItem('omniscope_private_import_prior_v1'),
    );
    assert.ok(priorRawStored, 'Prior raw snapshot pair must be persisted after a verified import');
    const priorPair = JSON.parse(priorRawStored);
    assert.equal(typeof priorPair.manifestRaw, 'string');
    assert.ok(priorPair.manifestRaw.length > 0);
    assert.equal(typeof priorPair.bundleRaw, 'string');
    assert.ok(priorPair.bundleRaw.length > 0);

    // qqz C1: pagehide (bfcache freeze) must drop the imported snapshot
    // from memory and DOM, not merely clear panel inputs.
    await privPage.evaluate(() => globalThis.dispatchEvent(new Event('pagehide')));
    assert.match(
      await privPage.locator('#private-place-list').innerText(),
      /No verified public snapshot imported in this session\./,
    );
    assert.equal(await privPage.locator('#snapshot-status').innerText(), '');

    // Finding #1: advance Private's persisted import floor, then attempt replaying the older snapshot (even with forged fixtureClock!)
    await privPage.evaluate(() => {
      localStorage.setItem(
        'omniscope_private_import_floor_v1',
        JSON.stringify({ localEpochFloor: 1, lastAuthorityIssued: '2030-01-01T11:30:00Z' }),
      );
    });
    const forgedClockSnap = JSON.parse(snapshotBytes);
    forgedClockSnap.fixtureClock = '2030-01-01T11:05:00Z';
    const replayPath = join(tmpDir, `${engineName}-replay.json`);
    writeFileSync(replayPath, JSON.stringify(forgedClockSnap), 'utf8');
    await privPage.setInputFiles('#snapshot-file', replayPath);
    await privPage.waitForFunction(() =>
      (document.getElementById('snapshot-status')?.textContent || '').includes('replay rejected'),
    );

    // Tamper 1 byte -> rejected
    const parsedSnap = JSON.parse(snapshotBytes);
    parsedSnap.bundleRaw = parsedSnap.bundleRaw.replace('Montreal', 'M0ntreal');
    const tamperedPath = join(tmpDir, `${engineName}-tampered.json`);
    writeFileSync(tamperedPath, JSON.stringify(parsedSnap), 'utf8');
    await privPage.setInputFiles('#snapshot-file', tamperedPath);
    await privPage.waitForFunction(() =>
      (document.getElementById('snapshot-status')?.textContent || '').includes('Rejected snapshot'),
    );
    report.checks.push({ label: `${engineName}-private-snapshot-handoff-replay-and-tamper-reject`, ok: true });

    // qqz V3: a present-but-corrupt persisted import floor must refuse the
    // import instead of silently clamping the replay/continuity checks away.
    await privPage.evaluate(() => {
      globalThis.localStorage.setItem(
        'omniscope_private_import_floor_v1',
        JSON.stringify({ localEpochFloor: 5, lastAuthorityIssued: 'corrupt', checkpoint: { generation: 'x' } }),
      );
    });
    await privPage.setInputFiles('#snapshot-file', snapshotPath);
    await privPage.waitForFunction(() =>
      (document.getElementById('snapshot-status')?.textContent || '').includes('import floor is corrupt'),
    );
    await privPage.evaluate(() => globalThis.localStorage.removeItem('omniscope_private_import_floor_v1'));

    // qqz P1-2: when the floor cannot be persisted (quota), the warning must
    // survive alongside the verified-snapshot message, not be overwritten.
    await privPage.evaluate(() => {
      const orig = Storage.prototype.setItem;
      globalThis.__floorSetItemOrig = orig;
      Storage.prototype.setItem = function (k, v) {
        if (k === 'omniscope_private_import_floor_v1') throw new DOMException('quota', 'QuotaExceededError');
        return orig.call(this, k, v);
      };
    });
    const quotaFloorPath = join(tmpDir, `${engineName}-quota-floor.json`);
    writeFileSync(quotaFloorPath, snapshotBytes, 'utf8');
    await privPage.setInputFiles('#snapshot-file', quotaFloorPath);
    await privPage.waitForFunction(() =>
      (document.getElementById('snapshot-status')?.textContent || '').includes('could not be persisted'),
    );
    assert.match(await privPage.locator('#snapshot-status').innerText(), /Verified imported snapshot/);
    await privPage.evaluate(() => {
      Storage.prototype.setItem = globalThis.__floorSetItemOrig;
      globalThis.localStorage.removeItem('omniscope_private_import_floor_v1');
    });

    // qqz P1-3: when the prior-snapshot store fails (quota), the stale prior
    // must be dropped (next import skips once) and the user warned — never
    // left in place to poison every later import.
    await privPage.evaluate(() => {
      const orig = Storage.prototype.setItem;
      globalThis.__priorSetItemOrig = orig;
      Storage.prototype.setItem = function (k, v) {
        if (k === 'omniscope_private_import_prior_v1') throw new DOMException('quota', 'QuotaExceededError');
        return orig.call(this, k, v);
      };
    });
    const quotaPriorPath = join(tmpDir, `${engineName}-quota-prior.json`);
    writeFileSync(quotaPriorPath, snapshotBytes, 'utf8');
    await privPage.setInputFiles('#snapshot-file', quotaPriorPath);
    await privPage.waitForFunction(() =>
      (document.getElementById('snapshot-status')?.textContent || '').includes('Prior snapshot could not be persisted'),
    );
    assert.equal(
      await privPage.evaluate(() => globalThis.localStorage?.getItem('omniscope_private_import_prior_v1')),
      null,
      'Stale prior snapshot must be dropped when its replacement cannot be stored',
    );
    await privPage.evaluate(() => {
      Storage.prototype.setItem = globalThis.__priorSetItemOrig;
    });

    // G0: export is off; records saved earlier stay readable and are never rewritten.
    await privPage.click('[data-tab="backup"]');
    assert.equal(await privPage.locator('#btn-export-backup').isDisabled(), true);
    assert.deepEqual(postBootRequests, [], `[${engineName}] Private emitted post-boot requests`);
    booted = false;
    const reload = async () => {
      await privPage.reload({ waitUntil: 'networkidle' });
      await privPage.waitForFunction(() => Boolean(document.getElementById('lesson-prompt')?.textContent));
    };
    const earlier = JSON.stringify({
      preferences: { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: 'CA' },
      practice: [{ lessonId: 'fr_01', last: '2030-01-01T10:00:00Z', rating: 'ready' }],
    });
    await privPage.evaluate((v) => localStorage.setItem('omniscope_private_v1', v), earlier);
    await reload();
    booted = true;
    assert.match(await summary(), /1\/12/);
    assert.equal(await privPage.locator('#saved-area-select').inputValue(), 'CA');
    await privPage.selectOption('#lesson-select', 'fr_02');
    await privPage.click('#btn-rate-ready');
    assert.match(await summary(), /2\/12/);
    await privPage.selectOption('#lesson-select', 'fr_03');
    await privPage.click('#btn-rate-ready');
    assert.match(await summary(), /3\/12/, 'Session changes must accumulate without saving');
    assert.equal(await stored(), earlier, 'Earlier records must not be rewritten');
    // qqz P1-4: the storage-event erase fallback (no BroadcastChannel
    // delivery) must fully reset in-memory state, like the broadcast path.
    await privPage.evaluate(() => {
      globalThis.localStorage.removeItem('omniscope_private_v1');
      globalThis.dispatchEvent(
        new StorageEvent('storage', { key: 'omniscope_private_erase_signal', newValue: 'erase' }),
      );
    });
    assert.match(await summary(), /0\/12/, 'Storage-event erase fallback must reset session state');
    await privPage.click('#btn-erase');
    assert.equal(await stored(), null, 'Erase must remove earlier records');
    assert.match(await summary(), /0\/12/);

    // Restore still reads a backup, into this session only.
    const secret = 'correct-horse-battery-99';
    const payload = {
      schema: 1,
      spec: 'OS-1.0-rc8',
      exported: '2030-01-01T10:00:00Z',
      preferences: { schema: 1, adaptation: true, paused: false, skips: 0, savedAreaId: 'CA' },
      practice: [{ lessonId: 'fr_01', last: '2030-01-01T10:00:00Z', rating: 'ready' }],
    };
    const rawBackup = await encryptPrivateExport(payload, secret);
    const upload = (name, text) =>
      privPage.setInputFiles('#restore-file', { name, mimeType: 'application/json', buffer: Buffer.from(text) });
    const preview = privPage.locator('#restore-preview');
    const stage = async () => {
      await privPage.click('#btn-stage-restore');
      await preview.waitFor({ state: 'visible', timeout: 7000 });
    };
    const rejected = async () => {
      await privPage.evaluate(() => (document.querySelector('#status-live').textContent = ''));
      await privPage.click('#btn-stage-restore');
      await privPage.waitForFunction(() =>
        document.querySelector('#status-live').textContent.includes('Restore rejected'),
      );
      assert.equal(await preview.isVisible(), false);
    };

    await privPage.click('[data-tab="backup"]');
    assert.match(await privPage.locator('#view-backup').innerText(), /Downloaded backups remain/);
    await upload('backup.json', rawBackup);
    await privPage.fill('#backup-passphrase', 'wrong-passphrase-000');
    await rejected();
    await privPage.fill('#backup-passphrase', secret);
    const env = JSON.parse(rawBackup);
    for (const bad of [
      { ...env, schema: 2 },
      { ...env, ciphertext: (env.ciphertext[0] === 'A' ? 'B' : 'A') + env.ciphertext.slice(1) },
    ]) {
      await upload('bad.json', JSON.stringify(bad));
      await rejected();
    }
    await upload('backup.json', rawBackup);
    await stage();
    await privPage.setInputFiles('#restore-file', []);
    assert.equal(await preview.isVisible(), false, 'Changing file must invalidate preview');
    await privPage.evaluate(() => document.querySelector('#btn-commit-restore').click());
    assert.match(await summary(), /0\/12/);
    await upload('backup.json', rawBackup);
    await stage();
    await privPage.fill('#backup-passphrase', 'changed-while-staged');
    assert.equal(await preview.isVisible(), false);
    await privPage.fill('#backup-passphrase', secret);
    await stage();
    await privPage.click('#btn-cancel-restore');
    assert.match(await summary(), /0\/12/);
    assert.equal(await preview.isVisible(), false);
    await privPage.setInputFiles('#restore-file', resolve(ROOT, 'tests/fixtures/backup-e49f146.json'));
    await stage();
    await privPage.click('#btn-commit-restore');
    assert.match(await summary(), /1\/12/);
    await upload('backup.json', rawBackup);
    await stage();
    await privPage.click('#btn-commit-restore');
    assert.match(await privPage.locator('#status-live').innerText(), /this session only/);
    assert.match(await summary(), /1\/12 · Adaptation: ON/);
    assert.equal(await stored(), null, 'Restore must not write private state');

    assert.deepEqual(
      postBootRequests,
      [],
      `[${engineName}] Private emitted post-boot requests: ${postBootRequests.join(', ')}`,
    );
    booted = false;
    await reload();
    assert.match(await summary(), /0\/12/);
    report.checks.push({ label: `${engineName}-private-g0-no-persistence-session-restore-zero-network`, ok: true });

    await privCtx.close();
  } finally {
    await browser.close();
  }
  console.log(`=== [${engineName}] PASSED (${report.checks.length} checks) ===`);
  writeRunRecord(`${engineName}-mcp-qa`, {
    status: 'PASS',
    executionKind: 'browser',
    browserEngine: engineName,
    details: { checkCount: report.checks.length, checks: report.checks },
  });
  return report;
}

async function runTwoProfilePrivacyProof() {
  console.log('\n=== [R08] Two-Profile Outbound Traffic Equivalence Proof (Chromium on dist/) ===');
  const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
  const { publicOrigin, privateOrigin } = await servers.start();
  const browser = await chromium.launch();
  try {
    const captureProfile = async (configurePrivate) => {
      const ctx = await browser.newContext();
      if (configurePrivate) {
        const pPriv = await ctx.newPage();
        await pPriv.goto(privateOrigin, { waitUntil: 'networkidle' });
        await pPriv.click('[data-tab="place"]');
        await pPriv.selectOption('#saved-area-select', 'CA_QC_MTL');
        await pPriv.click('[data-tab="practice"]');
        await pPriv.check('#chk-adaptation');
        await pPriv.click('#btn-rate-ready');
        await pPriv.close();
      }
      servers.publicTraffic.length = 0;
      const pPub = await ctx.newPage();
      await pPub.goto(publicOrigin, { waitUntil: 'networkidle' });
      await pPub.waitForFunction(() =>
        (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
      );
      const trace = servers.publicTraffic
        .filter((r) => r.path !== '/favicon.ico')
        .map((r) => ({
          method: r.method,
          path: r.path,
          headers: Object.fromEntries(
            Object.entries(r.headers).filter(([k]) =>
              ['cookie', 'referer', 'authorization', 'range'].includes(k.toLowerCase()),
            ),
          ),
        }))
        .sort((a, b) => a.path.localeCompare(b.path));
      await ctx.close();
      return trace;
    };

    const traceA = await captureProfile(true);
    const traceB = await captureProfile(false);
    const cmp = compareOutboundTraffic(traceA, traceB);
    assert.equal(cmp.ok, true, `Two-profile outbound traffic diverged: ${cmp.error}`);
    console.log(`=== [R08] PASSED (${traceA.length} identical public requests across Profile A & B) ===`);
    writeRunRecord('r08-privacy', {
      status: 'PASS',
      executionKind: 'browser',
      browserEngine: 'chromium',
      details: { identicalPublicRequests: traceA.length },
    });
  } finally {
    await browser.close();
    await servers.close();
  }
}

async function runSuspensionEpochAndTabHoldProof(tmpDir) {
  console.log(
    '\n=== [P4] Suspension Hold, Partial Epoch-Advance Durability (#2), Slow-Tab (#8) & Export-Clear (#9) ===',
  );
  const kp = generateAuthorityKeyPair('susp_test_k1');
  const dataDir = join(tmpDir, 'susp-data');
  const pubDir = join(dataDir, 'public');
  mkdirSync(join(pubDir, 'manifests'), { recursive: true });
  mkdirSync(join(pubDir, 'bundles'), { recursive: true });

  const areas = [{ id: 'W', label: 'World', level: 'world' }];
  const sources = [
    {
      id: 'src_1',
      label: 'Src',
      allowedHosts: ['www.gov.uk'],
      isPrimaryAuthority: true,
      reportingGranularity: 'world',
      rightsURL: 'https://www.gov.uk/rights',
      credit: 'Credit',
      checked: '2030-01-01T10:00:00Z',
      reviewDue: '2030-06-01T00:00:00Z',
      maxAgeSec: 86400,
    },
  ];
  const coverage = [
    {
      sourceId: 'src_1',
      areaId: 'W',
      domain: 'publicAffairs',
      checked: '2030-01-01T10:00:00Z',
      state: 'ok',
      completeness: 'complete',
    },
  ];
  const rep = {
    id: 'r1',
    eventId: 'e1',
    revision: 1,
    originId: 'o1',
    sourceId: 'src_1',
    domain: 'publicAffairs',
    areaIds: ['W'],
    title: 'Active story before hold',
    summary: 'Summary.',
    reason: 'Reason.',
    url: 'https://www.gov.uk/story',
    timeBasis: 'declared',
    occurred: '2030-01-01T09:00:00Z',
    published: '2030-01-01T09:00:00Z',
    retrieved: '2030-01-01T09:30:00Z',
    expires: '2030-01-02T09:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 2,
    reach: 2,
  };
  const asmt = {
    id: 'a1',
    reportId: 'r1',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['r1'],
    checked: '2030-01-01T10:00:00Z',
    until: '2030-01-02T09:00:00Z',
    rationale: 'Primary.',
  };

  const g1 = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: '00000000000000000000000000000001',
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas,
    sources,
    coverage,
    mandatoryGroups: [{ reports: [rep], assessments: [asmt] }],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });
  writeFileSync(
    join(dataDir, 'pinned-key.mjs'),
    `export const CLOCK_MODE = 'fixture'; export const FIXTURE_CLOCK_ISO = '2030-01-01T12:00:00Z'; export const PINNED_KEYS = Object.freeze({ ${JSON.stringify(kp.keyId)}: ${JSON.stringify(kp.publicKeyRaw.toString('hex'))} });\n`,
    'utf8',
  );
  writeFileSync(join(pubDir, 'authority.json'), g1.authorityRaw, 'utf8');
  writeFileSync(join(pubDir, 'current.json'), g1.manifestRaw, 'utf8');
  writeFileSync(join(pubDir, 'manifests', `${g1.manifest.generation}.json`), g1.manifestRaw, 'utf8');
  writeFileSync(join(pubDir, 'bundles', `${g1.manifest.generation}.json`), g1.bundleRaw, 'utf8');

  const servers = createAlphaServers({ dataRoot: dataDir, publicPort: 0, privatePort: 0 });
  const { publicOrigin } = await servers.start();
  const browser = await chromium.launch();
  try {
    // Subtest A: Finding #2 + #9 — Authenticated epoch advance (epoch 1) when /public/current.json is missing (404)
    // MUST durably commit epoch 1 + pending: true, clear old-epoch cards, and disable export!
    const ctxEpoch = await browser.newContext();
    const pEpoch = await ctxEpoch.newPage();
    await pEpoch.goto(publicOrigin, { waitUntil: 'networkidle' });
    await pEpoch.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
    );
    assert.equal(await pEpoch.locator('#world-list .card').count(), 1);
    assert.equal(await pEpoch.locator('#btn-export-bundle').isDisabled(), false);

    const epoch1Gen = packGeneration({
      spec: 'OS-1.0-rc8',
      epoch: 1,
      mode: 'purge',
      generation: '00000000000000000000000000000002',
      issued: '2030-01-01T11:20:00Z',
      validUntil: '2030-01-03T11:20:00Z',
      areas,
      sources,
      coverage,
      mandatoryGroups: [],
      epochChainPrev: [],
      epochChainComplete: true,
      signingKey: kp,
    });
    writeFileSync(join(pubDir, 'authority.json'), epoch1Gen.authorityRaw, 'utf8');
    rmSync(join(pubDir, 'current.json')); // Simulate manifest fetch failure mid-epoch-advance!

    await pEpoch.click('#btn-refresh');
    await pEpoch.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('unavailable'),
    );
    const persistedEpoch = await pEpoch.evaluate(() => JSON.parse(localStorage.getItem('omniscope_public_sync_v3')));
    assert.equal(persistedEpoch.localEpochFloor, 1, 'Epoch 1 advance MUST be persisted even when manifest fetch fails');
    assert.equal(persistedEpoch.pending, true, 'Epoch 1 partial advance MUST stay pending');
    assert.equal(await pEpoch.locator('#world-list .card').count(), 0, 'Old-epoch cards must be cleared');
    assert.equal(await pEpoch.locator('#btn-export-bundle').isDisabled(), true, 'Export MUST be disabled on hold');
    // A retry of the same authenticated epoch must finish its own pending transition.
    writeFileSync(join(pubDir, 'current.json'), epoch1Gen.manifestRaw, 'utf8');
    writeFileSync(join(pubDir, 'bundles', epoch1Gen.manifest.generation + '.json'), epoch1Gen.bundleRaw, 'utf8');
    await pEpoch.reload({ waitUntil: 'networkidle' });
    const recovered = await pEpoch.evaluate(() => JSON.parse(localStorage.getItem('omniscope_public_sync_v3')));
    assert.equal(recovered.localEpochFloor, 1);
    assert.equal(recovered.pending, false);
    assert.equal(recovered.currentGeneration, epoch1Gen.manifest.generation);
    assert.equal(await pEpoch.locator('#btn-export-bundle').isDisabled(), false);
    await ctxEpoch.close();

    // Restore G1 for Subtest B: Suspension hold + offline reload + two-tab propagation (#8)
    writeFileSync(join(pubDir, 'authority.json'), g1.authorityRaw, 'utf8');
    writeFileSync(join(pubDir, 'current.json'), g1.manifestRaw, 'utf8');

    const ctx = await browser.newContext();
    const tabA = await ctx.newPage();
    const tabB = await ctx.newPage();
    await tabA.goto(publicOrigin, { waitUntil: 'networkidle' });
    await tabB.goto(publicOrigin, { waitUntil: 'networkidle' });
    await tabA.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
    );
    await tabB.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Signature verified'),
    );

    // Publish authenticated suspension -> Tab B refreshes -> Tab A receives storage event and clears display + export!
    const susp = signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'suspended',
        issued: '2030-01-01T11:30:00Z',
        validUntil: '2030-01-03T11:30:00Z',
        epochChainComplete: true,
        epochChain: g1.authority.epochChain,
        suspensionReason: 'Mandatory emergency suspension test',
      },
      kp.privateKey,
    );
    writeFileSync(join(pubDir, 'authority.json'), JSON.stringify(susp), 'utf8');

    await tabB.click('#btn-refresh');
    await tabB.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Briefing suspended'),
    );
    await tabA.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('Briefing held'),
    );
    assert.equal(await tabA.locator('#world-list .card').count(), 0);
    assert.equal(await tabA.locator('#btn-export-bundle').isDisabled(), true);

    // Offline reload after suspension MUST remain blocked
    await tabB.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise((r) => {
            navigator.serviceWorker.addEventListener('controllerchange', r, { once: true });
            setTimeout(r, 1500);
          });
        }
      }
    });
    await ctx.setOffline(true);
    await tabB.reload({ waitUntil: 'domcontentloaded' });
    await tabB.waitForFunction(() =>
      (document.getElementById('status-live')?.textContent || '').includes('unavailable'),
    );
    assert.equal(await tabB.locator('#world-list .card').count(), 0);
    await ctx.close();

    console.log('=== [P4] PASSED (epoch-advance durability, two-tab suspension, export clear & offline hold) ===');
    writeRunRecord('p4-suspension', {
      status: 'PASS',
      executionKind: 'browser',
      browserEngine: 'chromium',
      details: { epochAdvanceDurableOnManifestFailure: true, twoTabSuspensionSync: true, exportClearedOnHold: true },
    });
  } finally {
    await browser.close();
    await servers.close();
  }
}

async function main() {
  const tmpDir = mkdtempSync(join(tmpdir(), 'omniscope-mcp-qa-'));
  const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
  const { publicOrigin, privateOrigin } = await servers.start();
  try {
    await runEngineSuite('chromium', chromium, { width: 360, height: 800 }, { publicOrigin, privateOrigin, tmpDir });
    await runEngineSuite('webkit', webkit, { width: 390, height: 844 }, { publicOrigin, privateOrigin, tmpDir });
  } finally {
    await servers.close();
  }
  await runTwoProfilePrivacyProof();
  await runSuspensionEpochAndTabHoldProof(tmpDir);
  rmSync(tmpDir, { recursive: true, force: true });
  console.log('\nALL MCP BROWSER QA GATES PASSED ON BUILT dist/ (Chromium + WebKit + axe-core + Offline + R08 + P4)');
}

main().catch((err) => {
  console.error('MCP Browser QA FAILED:', err);
  process.exit(1);
});
