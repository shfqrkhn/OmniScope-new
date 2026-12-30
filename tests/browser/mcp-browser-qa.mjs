/**
 * Autonomous Multi-Engine Browser QA Suite for OmniScope MCP (OS-1.0-rc8).
 * Runs headless Chromium (Android mobile + 320px) AND WebKit (iOS Safari engine)
 * with axe-core WCAG 2.2 AA auditing, true offline Service Worker reload,
 * two-profile outbound privacy capture, Public -> Private verified snapshot handoff,
 * P6 encrypted backup/restore round-trip, and P4 suspension/anti-rollback enforcement.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';

import { createAlphaServers } from '../../tools/serve-alpha.mjs';
import { compareOutboundTraffic } from '../../src/privacy/isolation-policy.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { packGeneration } from '../../publisher/pack.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const AXE_SOURCE = readFileSync(resolve(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');

async function runAxeAudit(page, label) {
  await page.addScriptTag({ content: AXE_SOURCE });
  const results = await page.evaluate(async () => {
    return window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
  });
  assert.equal(
    results.violations.length,
    0,
    `axe-core violations on ${label}:\n${JSON.stringify(results.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })), null, 2)}`,
  );
  return { label, passes: results.passes.length, violations: 0 };
}

async function runEngineSuite(engineName, browserType, viewport, { publicOrigin, privateOrigin, tmpDir }) {
  console.log(`\n=== [${engineName}] Starting MCP QA (${viewport.width}x${viewport.height}) ===`);
  const browser = await browserType.launch();
  const report = { engine: engineName, viewport, checks: [] };

  try {
    // 1. Public origin: load, verify Ed25519 snapshot, axe-core across all tabs, export verified snapshot
    const pubCtx = await browser.newContext({ viewport, acceptDownloads: true });
    const pubPage = await pubCtx.newPage();
    const pubErrors = [];
    pubPage.on('pageerror', (e) => pubErrors.push(e.message));
    pubPage.on('console', (m) => { if (m.type() === 'error') pubErrors.push(m.text()); });

    await pubPage.goto(publicOrigin, { waitUntil: 'networkidle' });
    await pubPage.waitForFunction(() => {
      const t = document.getElementById('status-live')?.textContent || '';
      return t.includes('Verified schema 3');
    });
    assert.equal(pubErrors.length, 0, `[${engineName}] Public console/page errors: ${pubErrors.join('; ')}`);

    // Open first <details> and run axe-core on World, Place, Sources
    await pubPage.locator('#world-list details summary').first().click();
    report.checks.push(await runAxeAudit(pubPage, `${engineName}-public-world`));
    await pubPage.click('[data-tab="place"]');
    report.checks.push(await runAxeAudit(pubPage, `${engineName}-public-place`));
    await pubPage.click('[data-tab="sources"]');
    report.checks.push(await runAxeAudit(pubPage, `${engineName}-public-sources`));

    // Verify zero horizontal overflow at 320px width
    await pubPage.setViewportSize({ width: 320, height: 640 });
    await pubPage.click('[data-tab="world"]');
    const pubOverflow = await pubPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(pubOverflow, false, `[${engineName}] Public horizontal overflow at 320px`);
    await pubPage.setViewportSize(viewport);

    // Export real verified snapshot file via download event
    const [dlSnapshot] = await Promise.all([
      pubPage.waitForEvent('download'),
      pubPage.click('#btn-export-bundle'),
    ]);
    const snapshotPath = join(tmpDir, `${engineName}-snapshot.json`);
    await dlSnapshot.saveAs(snapshotPath);
    const snapshotBytes = readFileSync(snapshotPath, 'utf8');
    assert.ok(snapshotBytes.includes('authorityRaw'), `[${engineName}] Exported snapshot missing authorityRaw`);
    report.checks.push({ label: `${engineName}-public-export-snapshot`, ok: true });

    // True offline reload test (Chromium supports SW offline seamlessly)
    if (engineName === 'chromium') {
      await pubPage.evaluate(async () => {
        if ('serviceWorker' in navigator) {
          await navigator.serviceWorker.ready;
          if (!navigator.serviceWorker.controller) {
            await new Promise((resolve) => {
              navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
              setTimeout(resolve, 1500);
            });
          }
        }
      });
      await pubCtx.setOffline(true);
      await pubPage.reload({ waitUntil: 'domcontentloaded' });
      try {
        await pubPage.waitForFunction(() => {
          const t = document.getElementById('status-live')?.textContent || '';
          return t.includes('Offline dated snapshot');
        }, { timeout: 6000 });
      } catch (e) {
        const diag = await pubPage.evaluate(() => ({
          status: document.getElementById('status-live')?.textContent,
          sync: Boolean(localStorage.getItem('omniscope_public_sync_v3')),
          swCtrl: Boolean(navigator.serviceWorker?.controller),
        }));
        throw new Error(`Offline reload wait failed: ${JSON.stringify(diag)} | errors=${JSON.stringify(pubErrors)}`);
      }
      const offlineCardCount = await pubPage.locator('#world-list .card').count();
      assert.ok(offlineCardCount >= 1, 'Expected cached cards during true offline reload');
      await pubCtx.setOffline(false);
      report.checks.push({ label: `${engineName}-public-offline-sw-reload`, ok: true, offlineCardCount });
    }
    await pubCtx.close();

    // 2a. Private origin WCAG 2.2 AA axe-core audit (uses bypassCSP ONLY in this separate audit context to inject axe.min.js)
    const privAxeCtx = await browser.newContext({ viewport, bypassCSP: true });
    const privAxePage = await privAxeCtx.newPage();
    await privAxePage.goto(privateOrigin, { waitUntil: 'networkidle' });
    await privAxePage.waitForFunction(() => Boolean(document.getElementById('lesson-prompt')?.textContent));
    report.checks.push(await runAxeAudit(privAxePage, `${engineName}-private-practice`));
    await privAxePage.click('[data-tab="place"]');
    report.checks.push(await runAxeAudit(privAxePage, `${engineName}-private-place`));
    await privAxePage.click('[data-tab="backup"]');
    report.checks.push(await runAxeAudit(privAxePage, `${engineName}-private-backup`));
    await privAxeCtx.close();

    // 2b. Private origin STRICT CSP (bypassCSP: false): prove inline script blocked, zero network after boot,
    // Public -> Private snapshot handoff, tampered rejection, P6 encrypted backup & staged restore
    const privCtx = await browser.newContext({ viewport, acceptDownloads: true });
    const privPage = await privCtx.newPage();
    const privErrors = [];
    const postBootRequests = [];
    let booted = false;
    privPage.on('pageerror', (e) => privErrors.push(e.message));
    privPage.on('console', (m) => { if (m.type() === 'error') privErrors.push(m.text()); });
    privPage.on('request', (req) => {
      if (booted && !req.url().startsWith('blob:') && !req.url().startsWith('data:')) {
        postBootRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    await privPage.goto(privateOrigin, { waitUntil: 'networkidle' });
    await privPage.waitForFunction(() => Boolean(document.getElementById('lesson-prompt')?.textContent));
    booted = true;
    assert.equal(privErrors.length, 0, `[${engineName}] Private boot errors: ${privErrors.join('; ')}`);

    // Positive CSP proof: inline script injection MUST be blocked on Private origin
    let inlineBlocked = false;
    try {
      await privPage.addScriptTag({ content: 'window.__cspBypassCheck = 1;' });
    } catch {
      inlineBlocked = true;
    }
    const injectedFlag = await privPage.evaluate(() => window.__cspBypassCheck === 1);
    assert.equal(injectedFlag, false, `[${engineName}] CSP failed to block inline script injection`);
    report.checks.push({ label: `${engineName}-private-csp-blocks-inline-script`, ok: true, threw: inlineBlocked });

    // Verify 320px zero overflow on Private
    await privPage.setViewportSize({ width: 320, height: 640 });
    const privOverflow = await privPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(privOverflow, false, `[${engineName}] Private horizontal overflow at 320px`);
    await privPage.setViewportSize(viewport);

    // Practice French: verify 12 lessons, level filter, zero draft persistence, adaptation + 2-skip pause
    await privPage.click('[data-tab="practice"]');
    const lessonCount = await privPage.locator('#lesson-select option').count();
    assert.equal(lessonCount, 12, `[${engineName}] Expected 12 bundled French lessons`);
    await privPage.fill('#draft-input', 'PRIVATE_DRAFT_DO_NOT_SAVE_42');
    await privPage.click('#btn-reveal');
    assert.equal(await privPage.locator('#model-box').isVisible(), true);
    await privPage.click('#btn-rate-ready');
    const persistedAfterPractice = await privPage.evaluate(() => localStorage.getItem('omniscope_private_v1') || '');
    assert.equal(persistedAfterPractice.includes('PRIVATE_DRAFT_DO_NOT_SAVE_42'), false, 'Draft leaked to storage!');
    await privPage.check('#chk-adaptation');
    await privPage.click('#btn-skip-lesson');
    await privPage.click('#btn-skip-lesson');
    assert.equal(await privPage.locator('#pause-banner').isVisible(), true, 'Expected 2-skip pause banner');

    // Public -> Private verified snapshot import + tampered snapshot rejection
    await privPage.click('[data-tab="place"]');
    await privPage.selectOption('#saved-area-select', 'CA');
    await privPage.setInputFiles('#snapshot-file', snapshotPath);
    await privPage.waitForFunction(() => (document.getElementById('snapshot-status')?.textContent || '').includes('Verified imported snapshot'));
    const privatePlaceCards = await privPage.locator('#private-place-list .card').count();
    assert.ok(privatePlaceCards >= 1, `[${engineName}] Expected imported Canadian card under Saved Place CA`);

    // Tamper 1 byte inside bundleRaw -> must be rejected!
    const parsedSnap = JSON.parse(snapshotBytes);
    parsedSnap.bundleRaw = parsedSnap.bundleRaw.replace('Montreal', 'M0ntreal');
    const tamperedPath = join(tmpDir, `${engineName}-tampered.json`);
    writeFileSync(tamperedPath, JSON.stringify(parsedSnap), 'utf8');
    await privPage.setInputFiles('#snapshot-file', tamperedPath);
    await privPage.waitForFunction(() => (document.getElementById('snapshot-status')?.textContent || '').includes('Rejected snapshot'));
    report.checks.push({ label: `${engineName}-private-snapshot-handoff-and-tamper-reject`, ok: true });

    // P6 Encrypted Backup Export -> Erase -> Wrong Passphrase -> Staged Restore -> Commit -> Reload
    await privPage.click('[data-tab="backup"]');
    await privPage.fill('#backup-passphrase', 'correct-horse-battery-99');
    const [dlBackup] = await Promise.all([
      privPage.waitForEvent('download'),
      privPage.click('#btn-export-backup'),
    ]);
    const backupPath = join(tmpDir, `${engineName}-backup.json`);
    await dlBackup.saveAs(backupPath);

    await privPage.click('[data-tab="practice"]');
    await privPage.click('#btn-erase');
    const afterErase = await privPage.evaluate(() => JSON.parse(localStorage.getItem('omniscope_private_v1')));
    assert.equal(afterErase.practice.length, 0);
    assert.equal(afterErase.preferences.savedAreaId, undefined);

    await privPage.click('[data-tab="backup"]');
    await privPage.setInputFiles('#restore-file', backupPath);
    await privPage.fill('#backup-passphrase', 'wrong-passphrase-000');
    await privPage.click('#btn-stage-restore');
    await privPage.waitForFunction(() => (document.getElementById('status-live')?.textContent || '').includes('Restore rejected'));
    assert.equal(await privPage.locator('#restore-preview').isVisible(), false);

    await privPage.fill('#backup-passphrase', 'correct-horse-battery-99');
    await privPage.click('#btn-stage-restore');
    await privPage.waitForFunction(() => !document.getElementById('restore-preview').hidden);
    await privPage.click('#btn-commit-restore');
    await privPage.waitForFunction(() => (document.getElementById('status-live')?.textContent || '').includes('restored atomically'));

    // Reload Private and verify restored state persists while zero network requests occurred during all actions
    assert.deepEqual(postBootRequests, [], `[${engineName}] Private emitted forbidden post-boot network requests: ${postBootRequests.join(', ')}`);
    booted = false;
    await privPage.reload({ waitUntil: 'networkidle' });
    const restoredAfterReload = await privPage.evaluate(() => JSON.parse(localStorage.getItem('omniscope_private_v1')));
    assert.equal(restoredAfterReload.preferences.savedAreaId, 'CA');
    assert.equal(restoredAfterReload.preferences.adaptation, true);
    assert.equal(restoredAfterReload.practice.length, 1);
    report.checks.push({ label: `${engineName}-private-p6-backup-restore-zero-network`, ok: true });

    await privCtx.close();
  } finally {
    await browser.close();
  }
  console.log(`=== [${engineName}] PASSED (${report.checks.length} checks) ===`);
  return report;
}

async function runTwoProfilePrivacyProof() {
  console.log('\n=== [R08] Two-Profile Outbound Traffic Equivalence Proof (Chromium) ===');
  const servers = createAlphaServers({ publicPort: 0, privatePort: 0 });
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
      await pPub.waitForFunction(() => (document.getElementById('status-live')?.textContent || '').includes('Verified schema 3'));
      // Strip volatile non-privacy transport headers (connection, user-agent, sec-ch-*) and normalize paths/methods/forbidden headers
      const trace = servers.publicTraffic
        .filter((r) => r.path !== '/favicon.ico')
        .map((r) => ({
          method: r.method,
          path: r.path,
          headers: Object.fromEntries(
            Object.entries(r.headers).filter(([k]) => ['cookie', 'referer', 'authorization', 'range'].includes(k.toLowerCase())),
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
  } finally {
    await browser.close();
    await servers.close();
  }
}

async function runSuspensionBrowserProof(tmpDir) {
  console.log('\n=== [P4] Authenticated Suspension Browser Hold Proof (Chromium) ===');
  const kp = generateAuthorityKeyPair('susp_test_k1');
  const dataDir = join(tmpDir, 'susp-data');
  const pubDir = join(dataDir, 'public');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(pubDir, 'manifests'), { recursive: true });
  mkdirSync(join(pubDir, 'bundles'), { recursive: true });

  const areas = [{ id: 'W', label: 'World', level: 'world' }];
  const sources = [{
    id: 'src_1', label: 'Src', allowedHosts: ['www.gov.uk'], isPrimaryAuthority: true,
    reportingGranularity: 'world', rightsURL: 'https://www.gov.uk/rights', credit: 'Credit',
    checked: '2030-01-01T10:00:00Z', reviewDue: '2030-06-01T00:00:00Z', maxAgeSec: 86400,
  }];
  const coverage = [{ sourceId: 'src_1', areaId: 'W', domain: 'publicAffairs', checked: '2030-01-01T10:00:00Z', state: 'ok', completeness: 'complete' }];
  const rep = {
    id: 'r1', eventId: 'e1', revision: 1, originId: 'o1', sourceId: 'src_1', domain: 'publicAffairs',
    areaIds: ['W'], title: 'Active story before suspension', summary: 'Summary.', reason: 'Reason.',
    url: 'https://www.gov.uk/story', timeBasis: 'declared', occurred: '2030-01-01T09:00:00Z',
    published: '2030-01-01T09:00:00Z', retrieved: '2030-01-01T09:30:00Z', expires: '2030-01-02T09:00:00Z',
    kind: 'observation', issuerState: 'active', impact: 2, reach: 2,
  };
  const asmt = {
    id: 'a1', reportId: 'r1', basis: 'authority', independentOriginsVerified: false,
    evidenceIds: ['r1'], checked: '2030-01-01T10:00:00Z', until: '2030-01-02T09:00:00Z', rationale: 'Primary.',
  };

  const g1 = packGeneration({
    spec: 'OS-1.0-rc8', epoch: 0, mode: 'initial', generation: '00000000000000000000000000000001',
    issued: '2030-01-01T11:00:00Z', validUntil: '2030-01-03T11:00:00Z',
    areas, sources, coverage, mandatoryGroups: [{ reports: [rep], assessments: [asmt] }],
    epochChainPrev: [], epochChainComplete: true, signingKey: kp,
  });
  writeFileSync(join(dataDir, 'pinned-key.mjs'), `export const CLOCK_MODE = 'fixture'; export const FIXTURE_CLOCK_ISO = '2030-01-01T12:00:00Z'; export const PINNED_KEYS = Object.freeze({ ${JSON.stringify(kp.keyId)}: ${JSON.stringify(kp.publicKeyRaw.toString('hex'))} });\n`, 'utf8');
  writeFileSync(join(pubDir, 'authority.json'), g1.authorityRaw, 'utf8');
  writeFileSync(join(pubDir, 'current.json'), g1.manifestRaw, 'utf8');
  writeFileSync(join(pubDir, 'manifests', `${g1.manifest.generation}.json`), g1.manifestRaw, 'utf8');
  writeFileSync(join(pubDir, 'bundles', `${g1.manifest.generation}.json`), g1.bundleRaw, 'utf8');

  const servers = createAlphaServers({ dataRoot: dataDir, publicPort: 0, privatePort: 0 });
  const { publicOrigin } = await servers.start();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(publicOrigin, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => (document.getElementById('status-live')?.textContent || '').includes('Verified schema 3'));
    assert.equal(await page.locator('#world-list .card').count(), 1);

    // Now publish an authenticated suspension AuthorityStatement
    const susp = signAuthorityStatement({
      schema: 3, spec: 'OS-1.0-rc8', keyId: kp.keyId, epoch: 0, state: 'suspended',
      issued: '2030-01-01T11:30:00Z', validUntil: '2030-01-03T11:30:00Z',
      epochChainComplete: true, epochChain: g1.authority.epochChain,
      suspensionReason: 'Mandatory emergency suspension test',
    }, kp.privateKey);
    writeFileSync(join(pubDir, 'authority.json'), JSON.stringify(susp), 'utf8');

    await page.click('#btn-refresh');
    await page.waitForFunction(() => (document.getElementById('status-live')?.textContent || '').includes('Briefing suspended'));
    assert.equal(await page.locator('#world-list .card').count(), 0, 'Prior cards must be cleared immediately on suspension');

    // Wait for SW controller, then reload offline -> display MUST remain blocked!
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise((resolve) => {
            navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
            setTimeout(resolve, 1500);
          });
        }
      }
    });
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => (document.getElementById('status-live')?.textContent || '').includes('unavailable'));
    assert.equal(await page.locator('#world-list .card').count(), 0, 'Offline reload after suspension MUST remain blocked');
    await ctx.close();
    console.log('=== [P4] PASSED (suspension clears display & stays blocked offline) ===');
  } finally {
    await browser.close();
    await servers.close();
  }
}

async function main() {
  const tmpDir = mkdtempSync(join(tmpdir(), 'omniscope-mcp-qa-'));
  const servers = createAlphaServers({ publicPort: 0, privatePort: 0 });
  const { publicOrigin, privateOrigin } = await servers.start();
  try {
    await runEngineSuite('chromium', chromium, { width: 360, height: 800 }, { publicOrigin, privateOrigin, tmpDir });
    await runEngineSuite('webkit', webkit, { width: 390, height: 844 }, { publicOrigin, privateOrigin, tmpDir });
  } finally {
    await servers.close();
  }
  await runTwoProfilePrivacyProof();
  await runSuspensionBrowserProof(tmpDir);
  rmSync(tmpDir, { recursive: true, force: true });
  console.log('\nALL MCP BROWSER QA GATES PASSED (Chromium + WebKit + axe-core + Offline + R08 + P4 Suspension)');
}

main().catch((err) => {
  console.error('MCP Browser QA FAILED:', err);
  process.exit(1);
});
