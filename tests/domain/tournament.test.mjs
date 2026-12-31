import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBracket, recordResult } from '../../src/domain/tournament.mjs';

const INVALID = { error: 'INVALID' };

test('P13 four-entrant bracket follows standard seeding', () => {
  assert.deepEqual(buildBracket(['A', 'B', 'C', 'D']), {
    entrants: ['A', 'B', 'C', 'D'],
    size: 4,
    rounds: 2,
    champion: null,
    matches: [
      { id: 'r1m1', round: 1, entrants: ['A', 'D'], winner: null },
      { id: 'r1m2', round: 1, entrants: ['B', 'C'], winner: null },
      { id: 'r2m1', round: 2, entrants: [null, null], winner: null },
    ],
  });
});

test('P13 byes preset top seeds and propagate at build time', () => {
  assert.deepEqual(buildBracket(['A', 'B', 'C']), {
    entrants: ['A', 'B', 'C'],
    size: 4,
    rounds: 2,
    champion: null,
    matches: [
      { id: 'r1m1', round: 1, entrants: ['A', null], winner: 'A' },
      { id: 'r1m2', round: 1, entrants: ['B', 'C'], winner: null },
      { id: 'r2m1', round: 2, entrants: ['A', null], winner: null },
    ],
  });
  const five = buildBracket(['A', 'B', 'C', 'D', 'E']);
  assert.equal(five.size, 8);
  assert.equal(five.rounds, 3);
  assert.deepEqual(
    five.matches.map((m) => [m.id, m.entrants, m.winner]),
    [
      ['r1m1', ['A', null], 'A'],
      ['r1m2', ['D', 'E'], null],
      ['r1m3', ['B', null], 'B'],
      ['r1m4', ['C', null], 'C'],
      ['r2m1', ['A', null], null],
      ['r2m2', ['B', 'C'], null],
      ['r3m1', [null, null], null],
    ],
  );
  assert.deepEqual(buildBracket([' A ', 'B']).entrants, ['A', 'B']);
});

test('P13 results advance winners and crown the champion purely', () => {
  const start = buildBracket(['A', 'B', 'C', 'D']);
  const before = JSON.stringify(start);
  const afterSemi1 = recordResult(start, 'r1m1', 'D');
  assert.deepEqual(afterSemi1.matches[2].entrants, ['D', null]);
  assert.equal(JSON.stringify(start), before);
  const afterSemi2 = recordResult(afterSemi1, 'r1m2', 'C');
  assert.deepEqual(afterSemi2.matches[2].entrants, ['D', 'C']);
  const done = recordResult(afterSemi2, 'r2m1', 'D');
  assert.equal(done.champion, 'D');
  assert.equal(done.matches[2].winner, 'D');
  assert.equal(afterSemi2.champion, null);
});

test('P13 invalid entrants are rejected', () => {
  assert.deepEqual(buildBracket([]), INVALID);
  assert.deepEqual(buildBracket(['A']), INVALID);
  assert.deepEqual(buildBracket(['A', 'A']), INVALID);
  assert.deepEqual(buildBracket(['A', ' A ']), INVALID);
  assert.deepEqual(buildBracket(['A', ' ']), INVALID);
  assert.deepEqual(buildBracket(['A', 42]), INVALID);
  assert.deepEqual(buildBracket('AB'), INVALID);
  assert.deepEqual(buildBracket(null), INVALID);
  assert.deepEqual(buildBracket(Array.from({ length: 65 }, (_, i) => `e${i}`)), INVALID);
  assert.equal(buildBracket(Array.from({ length: 64 }, (_, i) => `e${i}`)).size, 64);
});

test('P13qqz hand-crafted impossible brackets are rejected', () => {
  const base = buildBracket(['A', 'B', 'C', 'D']);
  const impossible = {
    ...base,
    matches: base.matches.map((m) =>
      m.id === 'r1m1'
        ? { ...m, entrants: ['A', 'B'], winner: 'A' }
        : m.id === 'r2m1'
          ? { ...m, entrants: ['B', null] }
          : m,
    ),
  };
  assert.deepEqual(recordResult(impossible, 'r1m2', 'C'), INVALID);
  const byeTruncated = buildBracket(['A', 'B', 'C']);
  const byeTampered = {
    ...byeTruncated,
    matches: byeTruncated.matches.map((m) => (m.id === 'r1m1' ? { ...m, winner: null } : m)),
  };
  assert.deepEqual(recordResult(byeTampered, 'r1m2', 'B'), INVALID);
  const wrongPairing = {
    ...base,
    matches: base.matches.map((m) =>
      m.id === 'r1m1' ? { ...m, entrants: ['A', 'B'] } : m.id === 'r1m2' ? { ...m, entrants: ['D', 'C'] } : m,
    ),
  };
  assert.deepEqual(recordResult(wrongPairing, 'r1m1', 'A'), INVALID);
  const advanced = recordResult(base, 'r1m1', 'D');
  const tamperedAdvance = {
    ...advanced,
    matches: advanced.matches.map((m) => (m.id === 'r2m1' ? { ...m, entrants: ['A', null] } : m)),
  };
  assert.deepEqual(recordResult(tamperedAdvance, 'r1m2', 'C'), INVALID);
});

test('P13 invalid results are rejected', () => {
  const bracket = buildBracket(['A', 'B', 'C', 'D']);
  assert.deepEqual(recordResult(bracket, 'r9m9', 'A'), INVALID);
  assert.deepEqual(recordResult(bracket, 'r1m1', 'C'), INVALID);
  assert.deepEqual(recordResult(bracket, 'r1m1', null), INVALID);
  assert.deepEqual(recordResult(bracket, 'r2m1', 'A'), INVALID);
  assert.deepEqual(recordResult(null, 'r1m1', 'A'), INVALID);
  assert.deepEqual(recordResult({ matches: [] }, 'r1m1', 'A'), INVALID);
  const decided = recordResult(bracket, 'r1m1', 'A');
  assert.deepEqual(recordResult(decided, 'r1m1', 'D'), INVALID);
  const byeBracket = buildBracket(['A', 'B', 'C']);
  assert.deepEqual(recordResult(byeBracket, 'r1m1', 'A'), INVALID);
});
