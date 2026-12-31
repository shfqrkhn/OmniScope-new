import assert from 'node:assert/strict';
import test from 'node:test';
import * as cap from '../../publisher/adapters/eccc-cap.mjs';

const stamp = (n) => '2030-01-01T10:0' + n + ':00Z';
const ref = (n) => 'fixture.invalid,id' + n + ',' + stamp(n);
const long = 'X'.repeat(222) + ' END';
function packet(n, type, refs = '', en = 'Synthetic', fr = 'Fictif', area = 'Montreal') {
  const block = (lang, description, instruction, place) =>
    `<info><language>${lang}</language><event>Test</event><description>${description}</description><instruction>${instruction}</instruction><expires>2030-01-01T16:00:00Z</expires><area><areaDesc>${place}</areaDesc></area></info>`;
  return `<alert><identifier>id${n}</identifier><sender>fixture.invalid</sender><sent>${stamp(n)}</sent><status>Actual</status><msgType>${type}</msgType><scope>Public</scope><references>${refs}</references>${block('fr-CA', fr, 'Texte intégral.', 'Montréal')}${block('en-CA', en, long, area)}</alert>`;
}
const xmls = [
  packet(1, 'Alert'),
  packet(2, 'Update', ref(1)),
  packet(3, 'Update', ref(2)),
  packet(4, 'Cancel', ref(3)),
];
const parse = (xml) => cap.parseEcccCapXml(xml, { url: 'https://fixture.invalid/test.cap' });
test('C2 keep bilingual text and whole instructions without clipped choices', () => {
  const a = parse(xmls[0]);
  assert.deepEqual(a.officialOptions, []);
  for (const text of ['Fictif', 'Synthetic', 'Texte intégral.', long]) assert.ok(a.report.verbatimAlert.includes(text));
  assert.deepEqual(a.report.areaIds, ['CA_QC_MTL']);
});
test('C2 cap applies to entire displayed string including both instructions', () => {
  const room = 4000 - parse(xmls[0]).report.verbatimAlert.length;
  const at = parse(packet(1, 'Alert', '', 'Synthetic', 'Fictif' + 'é'.repeat(room)));
  assert.equal(at.report.verbatimAlert.length, 4000);
  const over = parse(packet(1, 'Alert', '', 'Synthetic', 'Fictif' + 'é'.repeat(room + 1)));
  assert.equal(over.coverageImpact, 'partial');
  assert.equal(over.report, undefined);
});
test('C2 no unsupported precision from conflicting labels or multiple areas', () => {
  for (const xml of [
    packet(1, 'Alert', '', 'Synthetic', 'Fictif', 'Ottawa'),
    xmls[0].replace('</area>', '</area><area><areaDesc>Toronto</areaDesc></area>'),
  ]) {
    assert.deepEqual(parse(xml).report.areaIds, ['CA']);
  }
});
test('C2 shuffled updates and cancellation retain one consecutive history', () => {
  const parsed = xmls.map(parse);
  for (let n = 1; n <= 4; n++) {
    const chain = cap.resolveCapChain(parsed.slice(0, n).reverse());
    assert.equal(chain.ok, true);
    assert.equal(chain.reports.length, n);
    for (const [i, r] of chain.reports.entries()) {
      assert.equal(r.revision, i + 1);
      assert.equal(r.eventId, parsed[0].report.eventId);
      assert.equal(r.supersedesId, chain.reports[i - 1]?.id);
      assert.equal(r.issuerState, i === 3 ? 'withdrawn' : 'active');
    }
    assert.equal(chain.active?.id, n === 4 ? undefined : parsed[n - 1].report.id);
  }
});
test('C2 hold incomplete, ambiguous or invalid histories without an active tip', () => {
  for (const batch of [
    [xmls[1]],
    [xmls[0], xmls[2]],
    [xmls[0], xmls[3]],
    [xmls[0], packet(2, 'Update')],
    [xmls[0], packet(2, 'Update', ref(1).replace('fixture', 'other'))],
    [xmls[0], packet(2, 'Update', ref(1).replace(stamp(1), stamp(0)))],
    [...xmls, packet(5, 'Update', ref(4))],
    [...xmls.slice(0, 2), packet(3, 'Update', ref(1))],
    [xmls[0], xmls[0]],
    [xmls[0], packet(2, 'Update', ref(1), 'z'.repeat(4001))],
  ]) {
    const result = cap.resolveCapChain(batch.map(parse));
    assert.equal(result.coverageImpact, 'partial');
    assert.equal(result.active, undefined);
    assert.deepEqual(result.reports, []);
  }
});
test('C2 schema projection never revives prior tips on cancellation or expiry', async () => {
  const { projectSnapshot } = await import('../../src/schema3/validate-core.mjs');
  const areaId = 'CA_QC_MTL';
  const manifest = {
    issued: stamp(5),
    sources: [
      { id: 'src_eccc', reportingGranularity: 'municipality', maxAgeSec: 86400, reviewDue: '2030-01-02T00:00:00Z' },
    ],
    coverage: [{ areaId, sourceId: 'src_eccc', domain: 'hazards', state: 'ok', completeness: 'complete' }],
  };
  for (const length of [1, 2, 3, 4]) {
    const { reports, active } = cap.resolveCapChain(xmls.slice(0, length).map(parse));
    const bundle = {
      reports,
      areas: [
        { id: 'W', level: 'world' },
        { id: areaId, parentId: 'W', level: 'municipality' },
      ],
      links: [],
      decisions: [],
      assessments: active ? [{ reportId: active.id, basis: 'authority', until: active.expires }] : [],
    };
    const before = JSON.stringify(bundle);
    for (const now of [stamp(6), reports[0].expires]) {
      const result = projectSnapshot(manifest, bundle, now, areaId);
      assert.equal(result.ok, true, result.error);
      assert.deepEqual(result.place, length < 4 && now === stamp(6) ? [parse(xmls[0]).report.eventId] : []);
      assert.deepEqual(result.decisions, []);
      assert.equal(JSON.stringify(bundle), before);
    }
  }
});
test('C5 rejects processing instructions, oversized XML, and ignores comment-spoofed tags', () => {
  const xslt = `<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="https://evil.invalid/x.xsl"?>${xmls[0]}`;
  assert.equal(parse(xslt).ok, false);

  const spoofed = xmls[0].replace('<identifier>', '<!-- <identifier>spoof</identifier> --><identifier>');
  const res = parse(spoofed);
  assert.equal(res.ok, true, res.error);
  assert.equal(res.report.id, parse(xmls[0]).report.id);

  const oversized = packet(1, 'Alert', '', 'A'.repeat(260_000));
  assert.equal(parse(oversized).ok, false);
});
