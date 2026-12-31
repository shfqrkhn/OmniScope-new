import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { selectBriefing, selectForecasts } from '../../src/domain/selection.mjs';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/p1-cases.json', import.meta.url), 'utf8'));

function isoTime(hhmm) {
  return `${fixture.date}T${hhmm}:00Z`;
}

function rowToRecord(arr) {
  const [
    id,
    eventId,
    originId,
    revision,
    area,
    impact,
    reach,
    status,
    kind,
    published,
    retrieved,
    expires,
    supersedesId,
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

test('P1 input validation rejects malformed envelopes, invalid area trees, bad timestamps, bounds, and broken chains', () => {
  const INVALID = { error: 'INVALID' };
  const makeGood = () => ({
    now: '2030-01-01T12:00:00Z',
    issued: '2030-01-01T11:30:00Z',
    areas: { W: ['X', 'Y'], X: [], Y: [] },
    selectedArea: 'X',
    records: [
      {
        id: 'r1',
        eventId: 'e1',
        originId: 'o1',
        revision: 1,
        areaIds: ['X'],
        impact: 2,
        reach: 1,
        status: 'confirmed',
        kind: 'observation',
        occurred: '2030-01-01T10:00:00Z',
        published: '2030-01-01T10:30:00Z',
        retrieved: '2030-01-01T11:00:00Z',
        expires: '2030-01-01T13:00:00Z',
        supersedesId: null,
      },
    ],
  });

  // Envelope & timestamp errors
  for (const bad of [null, [], 'str', 42]) assert.deepEqual(selectBriefing(bad), INVALID);
  assert.deepEqual(selectBriefing({ ...makeGood(), now: '2030-02-30T12:00:00Z' }), INVALID); // Calendar rollover
  assert.deepEqual(selectBriefing({ ...makeGood(), now: '2030-01-01T12:00:00' }), INVALID); // Missing Z
  assert.deepEqual(selectBriefing({ ...makeGood(), now: 12345 }), INVALID);
  assert.deepEqual(selectBriefing({ ...makeGood(), issued: 'bad' }), INVALID);
  assert.deepEqual(selectBriefing({ ...makeGood(), records: 'not-array' }), INVALID);

  // Area tree errors
  for (const badAreas of [
    null,
    [],
    {},
    { 'bad id!': [] },
    { W: 'not-array' },
    { W: ['unknown'] },
    { W: ['X', 'X'], X: [] },
    { A: ['B'], B: ['A'] }, // Cycle / 0 roots
    { W1: [], W2: [] }, // 2 roots
    { W: ['X'], X: ['Y'], Y: ['X'] }, // Cycle below root
    { W: [], A: ['B'], B: ['A'] }, // Disconnected cycle
  ]) {
    assert.deepEqual(selectBriefing({ ...makeGood(), areas: badAreas }), INVALID);
  }
  assert.deepEqual(selectBriefing({ ...makeGood(), selectedArea: 'MISSING' }), INVALID);
  assert.deepEqual(selectBriefing({ ...makeGood(), selectedArea: 'bad id' }), INVALID);

  // Record field errors
  const mutRec = (fn) => {
    const g = makeGood();
    fn(g.records[0], g);
    return selectBriefing(g);
  };
  assert.deepEqual(selectBriefing({ ...makeGood(), records: [null] }), INVALID);
  assert.deepEqual(selectBriefing({ ...makeGood(), records: [[]] }), INVALID);
  assert.deepEqual(
    mutRec((r) => {
      r.id = 'bad id';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.eventId = '';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.originId = 'x'.repeat(65);
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r, g) => {
      g.records.push({ ...r });
    }),
    INVALID,
  ); // Duplicate id
  assert.deepEqual(
    mutRec((r) => {
      r.revision = 0;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.revision = 10001;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.revision = 1.5;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.areaIds = [];
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.areaIds = 'X';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.areaIds = ['X', 'X'];
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.areaIds = ['MISSING'];
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.impact = -1;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.impact = 4;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.impact = 1.5;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.reach = -1;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.reach = 4;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.status = 'bogus';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.kind = 'bogus';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.published = 'bad';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.retrieved = 'bad';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.expires = 'bad';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.published = '2030-01-01T11:01:00Z';
    }),
    INVALID,
  ); // published > retrieved
  assert.deepEqual(
    mutRec((r) => {
      r.retrieved = '2030-01-01T11:31:00Z';
    }),
    INVALID,
  ); // retrieved > issued
  assert.deepEqual(
    mutRec((r) => {
      r.expires = '2030-01-01T10:30:00Z';
    }),
    INVALID,
  ); // expires <= published

  // Observation vs forecast/scenario bounds
  assert.deepEqual(
    mutRec((r) => {
      r.validFrom = '2030-01-01T10:00:00Z';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.validTo = '2030-01-01T15:00:00Z';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.occurred = 'bad';
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.occurred = '2030-01-01T10:31:00Z';
    }),
    INVALID,
  ); // occurred > published
  assert.equal(
    mutRec((r) => {
      delete r.occurred;
    }).error,
    undefined,
  ); // occurred optional on observation

  const makeForecast = () => {
    const g = makeGood();
    delete g.records[0].occurred;
    g.records[0].kind = 'forecast';
    g.records[0].validFrom = '2030-01-01T11:00:00Z';
    g.records[0].validTo = '2030-01-01T14:00:00Z';
    return g;
  };
  assert.equal(selectBriefing(makeForecast()).error, undefined);
  {
    const f = makeForecast();
    f.records[0].kind = 'scenario';
    assert.equal(selectBriefing(f).error, undefined);
  }
  {
    const f = makeForecast();
    f.records[0].occurred = '2030-01-01T10:00:00Z';
    assert.deepEqual(selectBriefing(f), INVALID);
  }
  {
    const f = makeForecast();
    f.records[0].validFrom = 'bad';
    assert.deepEqual(selectBriefing(f), INVALID);
  }
  {
    const f = makeForecast();
    f.records[0].validTo = 'bad';
    assert.deepEqual(selectBriefing(f), INVALID);
  }
  {
    const f = makeForecast();
    f.records[0].validFrom = '2030-01-01T14:00:00Z'; // validFrom >= validTo
    assert.deepEqual(selectBriefing(f), INVALID);
  }
  {
    const f = makeForecast();
    f.records[0].expires = '2030-01-01T14:01:00Z'; // expires > validTo
    assert.deepEqual(selectBriefing(f), INVALID);
  }

  // Revision > 1 chain errors
  assert.deepEqual(
    mutRec((r) => {
      r.revision = 2;
      r.supersedesId = null;
    }),
    INVALID,
  );
  assert.deepEqual(
    mutRec((r) => {
      r.revision = 2;
      r.supersedesId = 'r1';
    }),
    INVALID,
  ); // self-supersede
  assert.deepEqual(
    mutRec((r) => {
      r.revision = 2;
      r.supersedesId = 'ghost';
    }),
    INVALID,
  );
  {
    const g = makeGood();
    g.records.push({ ...g.records[0], id: 'r2', eventId: 'e2', revision: 2, supersedesId: 'r1' });
    assert.deepEqual(selectBriefing(g), INVALID); // prev.eventId mismatch
  }
  {
    const g = makeGood();
    g.records.push({ ...g.records[0], id: 'r2', originId: 'o2', revision: 2, supersedesId: 'r1' });
    assert.deepEqual(selectBriefing(g), INVALID); // prev.originId mismatch
  }
  {
    const g = makeGood();
    g.records.push({ ...g.records[0], id: 'r2', revision: 2, supersedesId: 'r1' });
    g.records.push({ ...g.records[0], id: 'r3', revision: 3, supersedesId: 'r1' });
    assert.deepEqual(selectBriefing(g), INVALID); // prev.revision !== rec.revision - 1
  }
});

test('P1 ranking covers all tie-break levels (impact, reach, published, id/eventId), >5 caps, and sorted disputes', () => {
  const mk = (id, eventId, originId, impact, reach, published, status = 'confirmed', area = 'X') => ({
    id,
    eventId,
    originId,
    revision: 1,
    areaIds: [area],
    impact,
    reach,
    status,
    kind: 'observation',
    occurred: '2030-01-01T08:00:00Z',
    published,
    retrieved: '2030-01-01T11:00:00Z',
    expires: '2030-01-01T14:00:00Z',
    supersedesId: null,
  });

  // 7 confirmed events in X + 2 disputed events (E_z, E_a) + multiple competing records within one event
  const res = selectBriefing({
    now: '2030-01-01T12:00:00Z',
    issued: '2030-01-01T11:30:00Z',
    areas: { W: ['X', 'Y'], X: [], Y: [] },
    selectedArea: 'X',
    records: [
      // Same event E1 with 4 competing records testing impact, reach, published, id tie-breaks
      mk('r_e1_low', 'E1', 'o1', 1, 3, '2030-01-01T10:50:00Z'),
      mk('r_e1_r1', 'E1', 'o2', 2, 1, '2030-01-01T10:50:00Z'),
      mk('r_e1_old', 'E1', 'o3', 2, 2, '2030-01-01T10:00:00Z'),
      mk('r_e1_b', 'E1', 'o4', 2, 2, '2030-01-01T10:30:00Z'),
      mk('r_e1_a', 'E1', 'o5', 2, 2, '2030-01-01T10:30:00Z'),
      // Events to test event-level tie-breaks & 5-item cap on BOTH world & place
      mk('r_e2', 'E2', 'o1', 3, 0, '2030-01-01T09:00:00Z'), // #1 (impact 3)
      mk('r_e3', 'E3', 'o1', 2, 3, '2030-01-01T09:00:00Z'), // #2 (impact 2, reach 3)
      mk('r_e4', 'E4', 'o1', 2, 2, '2030-01-01T10:45:00Z'), // #3 (impact 2, reach 2, newer pub)
      mk('r_e5', 'E5', 'o1', 2, 2, '2030-01-01T10:30:00Z'), // tied with E1 -> E1 before E5 by eventId
      mk('r_e6', 'E6', 'o1', 0, 0, '2030-01-01T09:00:00Z'), // #6 -> excluded by 5-item cap
      mk('r_e7', 'E7', 'o1', 1, 0, '2030-01-01T09:00:00Z'), // #6 -> excluded
      // Disputed events unsorted in input -> must be sorted ASCII ascending
      mk('r_dz', 'DZ', 'o1', 3, 3, '2030-01-01T10:00:00Z', 'disputed'),
      mk('r_da', 'DA', 'o1', 1, 1, '2030-01-01T10:00:00Z', 'disputed'),
    ],
  });
  assert.deepEqual(res.world, ['E2', 'E3', 'E4', 'E1', 'E5']);
  assert.deepEqual(res.place, ['E2', 'E3', 'E4', 'E1', 'E5']);
  assert.deepEqual(res.disputed, ['DA', 'DZ']);

  // Unverified observation excluded, stronger-before-weaker record order preserved, multi-area record matches Place via .some()
  const edge = selectBriefing({
    now: '2030-01-01T12:00:00Z',
    issued: '2030-01-01T11:30:00Z',
    areas: { W: ['X', 'Y'], X: [], Y: [] },
    selectedArea: 'X',
    records: [
      mk('r_unv', 'E_UNV', 'o1', 3, 3, '2030-01-01T10:50:00Z', 'unverified', 'X'),
      mk('r_hi', 'E_WIN', 'o1', 3, 3, '2030-01-01T10:50:00Z', 'confirmed', 'X'),
      mk('r_lo', 'E_WIN', 'o2', 1, 0, '2030-01-01T09:00:00Z', 'confirmed', 'X'),
      { ...mk('r_multi', 'E_MULTI', 'o1', 2, 2, '2030-01-01T10:00:00Z', 'confirmed', 'X'), areaIds: ['X', 'Y'] },
    ],
  });
  assert.deepEqual(edge.world, ['E_WIN', 'E_MULTI']);
  assert.deepEqual(edge.place, ['E_WIN', 'E_MULTI']);
});

test('A2 out-of-order multi-revision chains sort numerically and reject gaps regardless of input order', () => {
  const mkRev = (rev, status = 'confirmed') => ({
    id: `r_${rev}`,
    eventId: 'E_ORD',
    originId: 'o1',
    revision: rev,
    areaIds: ['X'],
    impact: 2,
    reach: 1,
    status,
    kind: 'observation',
    occurred: '2030-01-01T10:00:00Z',
    published: `2030-01-01T10:${String(rev).padStart(2, '0')}:00Z`,
    retrieved: '2030-01-01T11:00:00Z',
    expires: '2030-01-01T14:00:00Z',
    supersedesId: rev === 1 ? null : `r_${rev - 1}`,
  });
  // Reverse 10-revision chain where tip (rev 10) is withdrawn; lexicographic sort would misorder '10' before '2'
  const rev10Down = Array.from({ length: 10 }, (_, i) => mkRev(10 - i, 10 - i === 10 ? 'withdrawn' : 'confirmed'));
  const res = selectBriefing({
    now: '2030-01-01T12:00:00Z',
    issued: '2030-01-01T11:30:00Z',
    areas: { W: ['X'], X: [] },
    selectedArea: 'X',
    records: rev10Down,
  });
  assert.deepEqual(res, { world: [], place: [], disputed: [] });

  // Out-of-order gap [rev 3, rev 1] must be rejected
  const gapRes = selectBriefing({
    now: '2030-01-01T12:00:00Z',
    issued: '2030-01-01T11:30:00Z',
    areas: { W: ['X'], X: [] },
    selectedArea: 'X',
    records: [mkRev(3), mkRev(1)],
  });
  assert.deepEqual(gapRes, { error: 'INVALID' });
});

function fcRec(id, eventId, overrides = {}) {
  return {
    id,
    eventId,
    originId: 'srcF',
    revision: 1,
    areaIds: ['X'],
    impact: 2,
    reach: 1,
    status: 'confirmed',
    kind: 'forecast',
    published: isoTime('10:30'),
    retrieved: isoTime('11:00'),
    expires: isoTime('13:30'),
    validFrom: isoTime('11:00'),
    validTo: isoTime('14:00'),
    supersedesId: null,
    ...overrides,
  };
}

function fcInput(records, selectedArea = 'X') {
  return {
    now: isoTime('12:00'),
    issued: isoTime('11:30'),
    areas: { W: ['X', 'Y'], X: [], Y: [] },
    selectedArea,
    records,
  };
}

test('P2 forecast lane selects current-window confirmed forecasts in place scope', () => {
  assert.deepEqual(selectForecasts(fcInput([fcRec('f1', 'evt_f1')])), { forecast: ['f1'] });
  // Future window has not started at now.
  assert.deepEqual(
    selectForecasts(
      fcInput([
        fcRec('f2', 'evt_f2', { validFrom: isoTime('13:00'), validTo: isoTime('16:00'), expires: isoTime('15:00') }),
      ]),
    ),
    { forecast: [] },
  );
  // Unverified forecasts are not selected.
  assert.deepEqual(selectForecasts(fcInput([fcRec('f3', 'evt_f3', { status: 'unverified' })])), { forecast: [] });
  // Out-of-scope area is not selected for the chosen place.
  assert.deepEqual(selectForecasts(fcInput([fcRec('f4', 'evt_f4', { areaIds: ['Y'] })])), { forecast: [] });
  // Scenario records are not forecasts.
  assert.deepEqual(selectForecasts(fcInput([fcRec('f5', 'evt_f5', { kind: 'scenario' })])), { forecast: [] });
  // Invalid input mirrors selectBriefing INVALID.
  assert.deepEqual(selectForecasts(null), { error: 'INVALID' });
});

test('P2 forecast lane suppresses disputed events and ranks like observations', () => {
  const disputedObs = {
    id: 'o1',
    eventId: 'evt_f1',
    originId: 'srcO',
    revision: 1,
    areaIds: ['X'],
    impact: 3,
    reach: 3,
    status: 'disputed',
    kind: 'observation',
    occurred: isoTime('10:00'),
    published: isoTime('10:30'),
    retrieved: isoTime('11:00'),
    expires: isoTime('13:00'),
    supersedesId: null,
  };
  assert.deepEqual(selectForecasts(fcInput([fcRec('f1', 'evt_f1'), disputedObs])), { forecast: [] });

  const hi = fcRec('f6', 'evt_hi', { impact: 3 });
  const lo = fcRec('f7', 'evt_lo', { impact: 1 });
  assert.deepEqual(selectForecasts(fcInput([lo, hi])), { forecast: ['f6', 'f7'] });
});

test('P2 forecast lane window boundary, descendant scope, and top-5 cap', () => {
  // validFrom == now is inside the window (inclusive lower bound).
  assert.deepEqual(selectForecasts(fcInput([fcRec('f8', 'evt_edge', { validFrom: isoTime('12:00') })])), {
    forecast: ['f8'],
  });
  // Forecast filed for a descendant of the selected area is in scope.
  assert.deepEqual(selectForecasts(fcInput([fcRec('f9', 'evt_desc')], 'W')), { forecast: ['f9'] });
  // Top-5 cap with impact/eventId ordering.
  const six = [
    fcRec('fa', 'evt_a', { impact: 3 }),
    fcRec('fb', 'evt_b', { impact: 2 }),
    fcRec('fc', 'evt_c', { impact: 2 }),
    fcRec('fd', 'evt_d', { impact: 1 }),
    fcRec('fe', 'evt_e', { impact: 1 }),
    fcRec('ff', 'evt_f', { impact: 0 }),
  ];
  assert.deepEqual(selectForecasts(fcInput(six)), { forecast: ['fa', 'fb', 'fc', 'fd', 'fe'] });
});

test('P2 forecast lane returns the confirmed representative across origins', () => {
  const a = fcRec('fa1', 'evt_multi', { originId: 'srcA', impact: 2 });
  const bUnverified = fcRec('fb1', 'evt_multi', { originId: 'srcB', impact: 3, status: 'unverified' });
  assert.deepEqual(selectForecasts(fcInput([bUnverified, a])), { forecast: ['fa1'] });

  const bObs = {
    id: 'fb2',
    eventId: 'evt_multi',
    originId: 'srcB',
    revision: 2,
    areaIds: ['X'],
    impact: 3,
    reach: 3,
    status: 'confirmed',
    kind: 'observation',
    occurred: isoTime('10:00'),
    published: isoTime('10:30'),
    retrieved: isoTime('11:00'),
    expires: isoTime('13:30'),
    supersedesId: 'fb1',
  };
  assert.deepEqual(selectForecasts(fcInput([bUnverified, bObs, a])), { forecast: ['fa1'] });
});
