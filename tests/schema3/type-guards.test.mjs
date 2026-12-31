// A1/A3/A6a negative controls (qqz red-team slice A): ID fields must be
// typeof-guarded strings, Decisions must cite latest confirmed evidence,
// and URLs must reject raw controls/explicit ports in the raw text.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { validateSnapshot } from '../../src/schema3/validate.mjs';

const sha256Hex = (str) => crypto.createHash('sha256').update(str, 'utf8').digest('hex');
const genId = (n) => n.toString(16).padStart(32, '0');

function report(overrides = {}) {
  return {
    id: 'rep_wx1',
    eventId: 'evt_wx1',
    revision: 1,
    originId: 'eccc_msc',
    sourceId: 'src_eccc',
    domain: 'hazards',
    areaIds: ['CA_QC_MTL'],
    title: 'Freezing rain warning for Montreal',
    summary: 'Freezing rain warning issued by ECCC MSC.',
    reason: 'Official primary weather warning.',
    url: 'https://dd.weather.gc.ca/today/alerts/cap/test.cap',
    timeBasis: 'declared',
    occurred: '2030-01-01T10:00:00Z',
    published: '2030-01-01T10:00:00Z',
    retrieved: '2030-01-01T10:05:00Z',
    expires: '2030-01-01T18:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 3,
    reach: 1,
    ...overrides,
  };
}

function bundle(overrides = {}) {
  return {
    schema: 3,
    generation: genId(1),
    areas: [
      { id: 'W', label: 'World', level: 'world' },
      { id: 'CA', label: 'Canada', level: 'country', parentId: 'W' },
      { id: 'CA_QC', label: 'Quebec', level: 'subdivision', parentId: 'CA' },
      { id: 'CA_QC_MTL', label: 'Montreal', level: 'municipality', parentId: 'CA_QC' },
    ],
    reports: [report()],
    assessments: [
      {
        id: 'asmt_wx1',
        reportId: 'rep_wx1',
        basis: 'authority',
        independentOriginsVerified: false,
        evidenceIds: ['rep_wx1'],
        checked: '2030-01-01T10:10:00Z',
        until: '2030-01-01T18:00:00Z',
        rationale: 'Verified primary CAP authority ECCC MSC.',
      },
    ],
    links: [],
    lessons: [],
    decisions: [],
    ...overrides,
  };
}

function manifest(bundleJson, overrides = {}) {
  return JSON.stringify({
    schema: 3,
    epoch: 0,
    spec: 'OS-1.0-rc8',
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    bundleBytes: Buffer.byteLength(bundleJson, 'utf8'),
    sha256: sha256Hex(bundleJson),
    sources: [
      {
        id: 'src_eccc',
        label: 'ECCC MSC CAP',
        allowedHosts: ['dd.weather.gc.ca'],
        isPrimaryAuthority: true,
        reportingGranularity: 'subdivision',
        rightsURL: 'https://dd.weather.gc.ca/licence',
        credit: 'Environment and Climate Change Canada',
        checked: '2030-01-01T10:05:00Z',
        reviewDue: '2030-06-01T00:00:00Z',
        maxAgeSec: 86400,
      },
    ],
    coverage: [
      {
        sourceId: 'src_eccc',
        areaId: 'CA_QC',
        domain: 'hazards',
        checked: '2030-01-01T10:05:00Z',
        state: 'ok',
        completeness: 'complete',
      },
    ],
    ...overrides,
  });
}

const check = (b, mOverrides) => {
  const raw = JSON.stringify(b);
  return validateSnapshot(manifest(raw, mOverrides), raw);
};

test('baseline bundle validates', () => {
  assert.equal(check(bundle()).ok, true);
});

test('A1: numeric Area.id is rejected, not coerced by RegExp.test', () => {
  const b = bundle();
  b.areas = [{ id: 123, label: 'World', level: 'world' }];
  const res = check(b);
  assert.equal(res.ok, false);
  assert.match(res.error, /Area\.id/);
});

test('A1: array Manifest.prior is rejected in regular mode', () => {
  const b = bundle();
  const raw = JSON.stringify(b);
  const m = JSON.parse(manifest(raw));
  m.mode = 'regular';
  m.prior = [genId(0)];
  m.priorHash = sha256Hex('prior');
  const res = validateSnapshot(JSON.stringify(m), raw);
  assert.equal(res.ok, false);
  assert.match(res.error, /prior/);
});

test('A1: numeric originId fails closed with {ok:false}, never throws', () => {
  const b = bundle({ reports: [report({ originId: 123 })] });
  let res;
  assert.doesNotThrow(() => {
    res = check(b);
  });
  assert.equal(res.ok, false);
});

test('A1: numeric Lesson.id and Decision.id are rejected', () => {
  const lessonBundle = bundle({
    lessons: [{ id: 42, prompt: 'Bonjour?', model: 'Hello?', level: 'beginner', credit: 'fixture' }],
  });
  assert.equal(check(lessonBundle).ok, false);
  const decisionBundle = bundle({
    decisions: [
      {
        id: 7,
        eventId: 'evt_wx1',
        evidenceIds: ['rep_wx1'],
        options: ['Check road conditions before travel'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-01T18:00:00Z',
      },
    ],
  });
  assert.equal(check(decisionBundle).ok, false);
});

test('A3: Decision citing a superseded revision is rejected at validation', () => {
  const r2 = report({
    id: 'rep_wx2',
    revision: 2,
    supersedesId: 'rep_wx1',
    published: '2030-01-01T10:30:00Z',
    retrieved: '2030-01-01T10:35:00Z',
  });
  const b = bundle({
    reports: [report(), r2],
    assessments: [
      {
        id: 'asmt_wx2',
        reportId: 'rep_wx2',
        basis: 'authority',
        independentOriginsVerified: false,
        evidenceIds: ['rep_wx2'],
        checked: '2030-01-01T10:40:00Z',
        until: '2030-01-01T18:00:00Z',
        rationale: 'Verified primary CAP authority ECCC MSC.',
      },
    ],
    decisions: [
      {
        id: 'dec_wx1',
        eventId: 'evt_wx1',
        evidenceIds: ['rep_wx1'],
        options: ['Check road conditions before travel'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-01T18:00:00Z',
      },
    ],
  });
  const res = check(b);
  assert.equal(res.ok, false);
  assert.match(res.error, /Decision/);
});

test('A3: Decision citing a withdrawn tip is rejected at validation', () => {
  const b = bundle({
    reports: [report({ issuerState: 'withdrawn' })],
    assessments: [],
    decisions: [
      {
        id: 'dec_wx1',
        eventId: 'evt_wx1',
        evidenceIds: ['rep_wx1'],
        options: ['Check road conditions before travel'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-01T18:00:00Z',
      },
    ],
  });
  const res = check(b);
  assert.equal(res.ok, false);
  assert.match(res.error, /Decision/);
});

test('A6a: explicit port and raw control characters in URLs are rejected from raw text', () => {
  const portBundle = bundle({ reports: [report({ url: 'https://dd.weather.gc.ca:443/x.cap' })] });
  assert.equal(check(portBundle).ok, false);
  const tabBundle = bundle({ reports: [report({ url: 'https://dd.weather.gc.ca/x\t.cap' })] });
  assert.equal(check(tabBundle).ok, false);
});
