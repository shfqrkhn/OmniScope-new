// H4: a live dry run with an update and a cancel publishes the replaced alert. No network.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runLiveDryRun } from '../../publisher/run-live.mjs';
import { projectSnapshot } from '../../src/schema3/validate-core.mjs';

const at = (minutes) =>
  new Date(Math.floor(Date.now() / 1000) * 1000 + minutes * 60_000).toISOString().replace('.000Z', 'Z');
const sent = { a: at(-30), b: at(-29), a2: at(-10), bX: at(-9) };
const cap = (id, msgType, headline, ref) =>
  `<?xml version="1.0"?><alert><identifier>${id}</identifier><sender>s</sender><sent>${sent[id]}</sent><status>Actual</status><msgType>${msgType}</msgType><scope>Public</scope>${ref ? `<references>s,${ref},${sent[ref]}</references>` : ''}<info><language>en-CA</language><event>wind</event><headline>${headline}</headline><severity>Severe</severity><urgency>Expected</urgency><expires>${at(300)}</expires><area><areaDesc>Montreal</areaDesc></area></info></alert>`;

async function run(liveDir, files) {
  const real = globalThis.fetch;
  let listed = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const file = u.match(/\/CWUL\/\d\d\/(\w+)\.cap$/);
    if (file) return new Response(files[file[1]]);
    if (/\/CWUL\/\d\d\/$/.test(u) && !listed) {
      listed = true;
      return new Response(
        Object.keys(files)
          .map((f) => `<a href="${f}.cap">x</a>`)
          .join(''),
      );
    }
    if (/\/CW(UL|TO)\/$/.test(u)) return new Response('');
    return new Response('', { status: 404 });
  };
  try {
    await runLiveDryRun({ liveDir, env: { OMNISCOPE_LIVE_DRILL_ACK: 'local-dry-run-only' } });
  } finally {
    globalThis.fetch = real;
  }
  const read = (name) => JSON.parse(readFileSync(join(liveDir, 'public', name), 'utf8'));
  const manifest = read('current.json');
  const bundle = read(`bundles/${manifest.generation}.json`);
  const view = projectSnapshot(manifest, bundle, at(1), 'CA_QC_MTL');
  assert.equal(view.ok, true, view.error);
  const titles = view.place.map((eventId) => {
    const revisions = bundle.reports.filter((r) => r.eventId === eventId).sort((x, y) => y.revision - x.revision);
    return revisions[0].title;
  });
  return titles.sort();
}

test('update replaces its alert and cancel removes it, across runs and within one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-live-'));
  try {
    assert.deepEqual(await run(dir, { a: cap('a', 'Alert', 'Alert A'), b: cap('b', 'Alert', 'Alert B') }), [
      'Alert A',
      'Alert B',
    ]);
    const second = { a2: cap('a2', 'Update', 'Alert A updated', 'a'), bX: cap('bX', 'Cancel', 'Alert B ended', 'b') };
    assert.deepEqual(await run(dir, second), ['Alert A updated']);
    assert.deepEqual(await run(dir, second), ['Alert A updated']);
    const oneRun = mkdtempSync(join(tmpdir(), 'omniscope-live-'));
    try {
      const all = { a: cap('a', 'Alert', 'Alert A'), a2: cap('a2', 'Update', 'Alert A updated', 'a') };
      assert.deepEqual(await run(oneRun, all), ['Alert A updated']);
    } finally {
      rmSync(oneRun, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
