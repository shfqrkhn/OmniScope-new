import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreEcccCap,
  mapEcccAreaIds,
  extractCapOptions,
  scoreTsunami,
  scoreGovUk,
} from '../../publisher/rubric.mjs';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';

test('Editorial rubric deterministically scores ECCC CAP, Tsunami, and GOV.UK items', () => {
  assert.deepEqual(
    scoreEcccCap({ severity: 'Severe', urgency: 'Immediate', headline: 'Winter storm warning in effect' }),
    { impact: 3, reach: 2, reason: 'High-severity (Severe) official weather warning issued by ECCC MSC.' },
  );
  assert.equal(scoreEcccCap({ severity: 'Severe', headline: 'yellow warning - storm surge - ended' }).impact, 1);
  assert.equal(scoreEcccCap({ severity: 'Moderate', headline: 'yellow advisory - fog - in effect' }).impact, 2);

  assert.deepEqual(mapEcccAreaIds('CWUL', 'Metro Montreal - Laval'), ['CA_QC_MTL']);
  assert.deepEqual(mapEcccAreaIds('CWTO', 'City of Toronto'), ['CA_ON_TOR']);
  assert.deepEqual(mapEcccAreaIds('CWUL', 'Abitibi'), ['CA_QC']);

  const opts = extractCapOptions('Avoid non-essential travel until conditions improve.\nPrepare for possible power outages.\nCheck highway updates before departing.');
  assert.equal(opts.length, 3);
  assert.match(opts[0], /Avoid non-essential travel/);

  assert.equal(scoreTsunami({ title: 'Tsunami Warning #1', summary: 'Hazardous waves possible' }).impact, 3);
  assert.equal(scoreTsunami({ title: 'Tsunami Information Statement', summary: 'No tsunami threat' }).impact, 1);

  assert.equal(scoreGovUk({ documentType: 'world_news_story', title: 'Joint statement' }).reach, 3);
  assert.equal(scoreGovUk({ documentType: 'press_release', title: 'National budget update' }).impact, 2);
});

test('Bundled French lessons provide 12 unique original lessons across all 3 levels', () => {
  assert.equal(BUNDLED_LESSONS.length, 12);
  const ids = new Set(BUNDLED_LESSONS.map((l) => l.id));
  assert.equal(ids.size, 12);
  const levels = new Set(BUNDLED_LESSONS.map((l) => l.level));
  assert.deepEqual(levels, new Set(['beginner', 'intermediate', 'advanced']));
});
