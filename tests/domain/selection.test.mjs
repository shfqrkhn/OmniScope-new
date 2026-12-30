import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selectBriefing } from '../../src/domain/selection.mjs';

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/p1-cases.json', import.meta.url), 'utf8'),
);

function isoTime(hhmm) {
  return `${fixture.date}T${hhmm}:00Z`;
}

function rowToRecord(arr) {
  const [
    id, eventId, originId, revision, area, impact, reach,
    status, kind, published, retrieved, expires, supersedesId,
  ] = arr;
  const rec = {
    id,
    eventId,
    originId,
    revision,
    areaIds: [area],
    impact,
    reach,
    status,
    kind,
    published: isoTime(published),
    retrieved: isoTime(retrieved),
    expires: isoTime(expires),
    supersedesId,
  };
  if (kind === 'observation') {
    rec.occurred = isoTime(fixture.occurredUTC);
  }
  return rec;
}

function buildCaseInput(caseName, selectedArea) {
  let records = fixture.base.map(rowToRecord);
  let now = isoTime(fixture.nowUTC);
  const op = fixture.operations[caseName];

  if (op === 'reverse base') {
    records = records.reverse();
  } else if (typeof op === 'string' && op.startsWith('append variants.')) {
    const key = op.slice('append variants.'.length);
    records.push(rowToRecord(fixture.variants[key]));
  } else if (op && typeof op === 'object') {
    if (op.editId) {
      records = records.map((r) => {
        if (r.id !== op.editId) return r;
        const copy = { ...r, kind: op.kind, validFrom: isoTime(op.validFrom), validTo: isoTime(op.validTo) };
        delete copy.occurred;
        return copy;
      });
    } else if (op.nowUTC) {
      now = isoTime(op.nowUTC);
    } else if (op.cloneId) {
      const orig = records.find((r) => r.id === op.cloneId);
      records.push({ ...orig, id: op.newId });
    }
  }

  return {
    now,
    issued: isoTime(fixture.issuedUTC),
    areas: fixture.children,
    selectedArea,
    records,
  };
}

function letters(str) {
  return str ? str.split('') : [];
}

for (const [caseName, expWorld, expX, expY, expDisputed] of fixture.expect) {
  test(`P1 fixture case: ${caseName}`, () => {
    if (expWorld === 'INVALID') {
      const res = selectBriefing(buildCaseInput(caseName, 'X'));
      assert.deepEqual(res, { error: 'INVALID' });
      return;
    }

    const resX = selectBriefing(buildCaseInput(caseName, 'X'));
    assert.deepEqual(resX, {
      world: letters(expWorld),
      place: letters(expX),
      disputed: letters(expDisputed),
    });

    const resY = selectBriefing(buildCaseInput(caseName, 'Y'));
    assert.deepEqual(resY, {
      world: letters(expWorld),
      place: letters(expY),
      disputed: letters(expDisputed),
    });
  });
}

test('P1 tie-break sorts tied events by eventId ascending even when winning reportIds are reversed', () => {
  const input = {
    now: isoTime('12:00'),
    issued: isoTime('11:30'),
    areas: { W: ['X', 'Y'], X: [], Y: [] },
    selectedArea: 'X',
    records: [
      {
        id: 'rep_A',
        eventId: 'evt_2',
        originId: 'src2',
        revision: 1,
        areaIds: ['X'],
        impact: 3,
        reach: 2,
        status: 'confirmed',
        kind: 'observation',
        occurred: isoTime('10:00'),
        published: isoTime('10:30'),
        retrieved: isoTime('11:00'),
        expires: isoTime('13:00'),
        supersedesId: null,
      },
      {
        id: 'rep_Z',
        eventId: 'evt_1',
        originId: 'src1',
        revision: 1,
        areaIds: ['X'],
        impact: 3,
        reach: 2,
        status: 'confirmed',
        kind: 'observation',
        occurred: isoTime('10:00'),
        published: isoTime('10:30'),
        retrieved: isoTime('11:00'),
        expires: isoTime('13:00'),
        supersedesId: null,
      },
    ],
  };
  const res = selectBriefing(input);
  assert.deepEqual(res, { world: ['evt_1', 'evt_2'], place: ['evt_1', 'evt_2'], disputed: [] });
});

test('P1 expired dispute disappears at expiry', () => {
  const input = buildCaseInput('dispute', 'X');
  input.now = isoTime('13:00');
  const res = selectBriefing(input);
  assert.deepEqual(res, { world: [], place: [], disputed: [] });
});

test('P1 Place picks an in-scope representative when an event has multiple confirmed observations', () => {
  const input = buildCaseInput('base', 'X');
  // Add a stronger observation for event B located in X
  input.records.push({
    id: 'B_local',
    eventId: 'B',
    originId: 'srcB2',
    revision: 1,
    areaIds: ['X'],
    impact: 2,
    reach: 1,
    status: 'confirmed',
    kind: 'observation',
    occurred: isoTime('10:00'),
    published: isoTime('10:30'),
    retrieved: isoTime('11:00'),
    expires: isoTime('13:00'),
    supersedesId: null,
  });
  const res = selectBriefing(input);
  assert.deepEqual(res.world, ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(res.place, ['A', 'B', 'C', 'F']);
});

test('P1 rejects omitted supersedesId on revision 1, non-null supersedesId on revision 1, and non-consecutive chains', () => {
  const omitted = buildCaseInput('base', 'X');
  delete omitted.records[0].supersedesId;
  assert.deepEqual(selectBriefing(omitted), { error: 'INVALID' });

  const badRev1 = buildCaseInput('base', 'X');
  badRev1.records[0].supersedesId = 'ghost';
  assert.deepEqual(selectBriefing(badRev1), { error: 'INVALID' });

  const badGap = buildCaseInput('base', 'X');
  badGap.records.push({
    ...badGap.records[0],
    id: 'A3',
    revision: 3,
    supersedesId: 'A',
  });
  assert.deepEqual(selectBriefing(badGap), { error: 'INVALID' });
});
