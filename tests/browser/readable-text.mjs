// H2: what a person reads holds no raw timestamps, pipe separators or internal IDs.
// The verbatim official warning and citation links are source text and are left out.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const RULES = [
  ['raw timestamp', /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/],
  ['pipe separator', /\|/],
  ['record ID', /\b(rep|asmt|src|evt|chain|org|orig|fr)_\w+/i],
  ['area ID', /\b(CA|GB)_[A-Z]{2}\w*/],
  ['sync internals', /\bschema \d|\bGen [0-9a-f]{4}\b|\bEpoch \d/i],
];

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { publicOrigin, privateOrigin } = await servers.start();
const tmp = mkdtempSync(join(tmpdir(), 'omniscope-read-'));
const found = [];
const screens = [];

async function read(page, screen) {
  const text = await page.evaluate(() => {
    for (const d of document.querySelectorAll('details')) d.open = true;
    const hidden = [...document.querySelectorAll('pre.verbatim')];
    for (const el of hidden) el.hidden = true;
    const out = document.body.innerText;
    for (const el of hidden) el.hidden = false;
    return out.replace(/https?:\/\/\S+/g, '');
  });
  screens.push(screen);
  for (const line of text.split('\n')) {
    for (const [name, re] of RULES) if (re.test(line)) found.push(`${screen}: ${name}: ${line.trim().slice(0, 140)}`);
  }
}

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const pub = await ctx.newPage();
  await pub.goto(publicOrigin);
  await pub.locator('#world-list .card').first().waitFor();
  await read(pub, 'world');
  await pub.click('[data-tab="place"]');
  for (const area of await pub.locator('#area-select option').evaluateAll((o) => o.map((x) => x.value))) {
    await pub.selectOption('#area-select', area);
    await read(pub, `place ${area}`);
  }
  await pub.click('[data-tab="sources"]');
  await read(pub, 'sources');
  const download = pub.waitForEvent('download');
  await pub.click('#btn-export-bundle');
  const snapshot = join(tmp, 'snapshot.json');
  await (await download).saveAs(snapshot);

  const priv = await ctx.newPage();
  await priv.goto(privateOrigin);
  await priv.click('[data-tab="practice"]');
  await priv.click('#btn-rate-ready');
  await read(priv, 'practice');
  await priv.click('[data-tab="place"]');
  await priv.selectOption('#saved-area-select', 'CA');
  await priv.setInputFiles('#snapshot-file', snapshot);
  await priv.waitForFunction(() => document.querySelector('#snapshot-status').textContent.includes('Verified'));
  await read(priv, 'private place');
  await priv.click('[data-tab="backup"]');
  await read(priv, 'backup');
} finally {
  await browser.close();
  await servers.close();
  rmSync(tmp, { recursive: true, force: true });
}
assert.deepEqual([...new Set(found)], []);
writeRunRecord('readable-text', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { screens: screens.length },
});
console.log(`Readable text: ${screens.length} screens checked, none raw.`);
