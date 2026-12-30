import assert from 'node:assert/strict';
import test from 'node:test';
import { extractCapOptions, mapEcccAreaIds, scoreEcccCap, scoreGovUk, scoreTsunami } from '../../publisher/rubric.mjs';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';

test('scoreEcccCap covers all severity, urgency, msgType, headline, and default branches', () => {
  assert.deepEqual(scoreEcccCap(), {
    impact: 1,
    reach: 1,
    reason: 'Routine meteorological statement or minor advisory issued by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ msgType: 'Cancel', severity: 'Extreme', headline: 'Winter storm warning' }), {
    impact: 1,
    reach: 1,
    reason: 'Official meteorological alert ended or cancelled by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Severe', headline: 'yellow warning - storm surge - ended' }), {
    impact: 1,
    reach: 1,
    reason: 'Official meteorological alert ended or cancelled by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Extreme', urgency: 'Future', headline: 'Heat' }), {
    impact: 3,
    reach: 2,
    reason: 'High-severity (Extreme) official weather warning issued by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Severe', urgency: 'Immediate', headline: 'Tornado' }), {
    impact: 3,
    reach: 2,
    reason: 'High-severity (Severe) official weather warning issued by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Severe', urgency: 'Expected', headline: 'Winter storm warning' }), {
    impact: 3,
    reach: 2,
    reason: 'High-severity (Severe) official weather warning issued by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Severe', urgency: 'Future', headline: 'Special statement' }), {
    impact: 2,
    reach: 1,
    reason: 'Moderate/severe official weather advisory or warning issued by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Moderate', headline: 'yellow advisory - fog - in effect' }), {
    impact: 2,
    reach: 1,
    reason: 'Moderate/severe official weather advisory or warning issued by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Moderate', headline: 'Flood watch issued' }), {
    impact: 2,
    reach: 1,
    reason: 'Moderate/severe official weather advisory or warning issued by ECCC MSC.',
  });
  assert.deepEqual(scoreEcccCap({ severity: 'Moderate', headline: 'Routine bulletin' }), {
    impact: 1,
    reach: 1,
    reason: 'Routine meteorological statement or minor advisory issued by ECCC MSC.',
  });
});

test('mapEcccAreaIds covers cities, accents, fallback offices, and unknown office', () => {
  assert.deepEqual(mapEcccAreaIds('CWUL', 'Metro Montréal - Laval'), ['CA_QC_MTL']);
  assert.deepEqual(mapEcccAreaIds('CWUL', 'Longueuil'), ['CA_QC_MTL']);
  assert.deepEqual(mapEcccAreaIds('CWUL', 'Ville de Québec'), ['CA_QC_QBC']);
  assert.deepEqual(mapEcccAreaIds('CWUL', 'Quebec City and Lévis'), ['CA_QC_QBC']);
  assert.deepEqual(mapEcccAreaIds('CWTO', 'Ottawa - Gatineau'), ['CA_ON_OTT']);
  assert.deepEqual(mapEcccAreaIds('CWTO', 'City of Toronto'), ['CA_ON_TOR']);
  assert.deepEqual(mapEcccAreaIds('CWTO', 'Mississauga - Brampton - York Region'), ['CA_ON_TOR']);
  assert.deepEqual(mapEcccAreaIds('cwul', 'Abitibi'), ['CA_QC']);
  assert.deepEqual(mapEcccAreaIds('cwto', 'Thunder Bay'), ['CA_ON']);
  assert.deepEqual(mapEcccAreaIds('CWHX', 'Halifax'), ['CA']);
  assert.deepEqual(mapEcccAreaIds(), ['CA']);
});

test('extractCapOptions normalizes whitespace/controls, deduplicates, filters boilerplate, and caps length/count', () => {
  assert.deepEqual(extractCapOptions(null), []);
  assert.deepEqual(extractCapOptions('   '), []);
  const text = [
    '### Footer header ignored',
    'Continue to monitor alerts and forecasts.',
    'Short.',
    '  Avoid\t\x07non-essential   travel until conditions improve!  ',
    'Avoid non-essential travel until conditions improve!',
    'Prepare for possible power outages? Check emergency supplies.',
    'Keep off frozen lakes and rivers during thaw.',
    'Fifth sentence should be capped at 3 options.',
  ].join('\r\n');
  const opts = extractCapOptions(text);
  assert.deepEqual(opts, [
    'Avoid non-essential travel until conditions improve!',
    'Prepare for possible power outages?',
    'Check emergency supplies.',
  ]);
  const longLine = `Take immediate shelter ${'a'.repeat(300)}.`;
  assert.equal(extractCapOptions(longLine)[0].length, 220);
  // Exact boundary 12 chars included, 11 chars excluded
  assert.deepEqual(extractCapOptions('12345678901\n123456789012'), ['123456789012']);
});

test('scoreTsunami and scoreGovUk cover all positive, negation, and default branches', () => {
  assert.deepEqual(scoreTsunami(), {
    impact: 1,
    reach: 2,
    reason: 'Official NOAA/NWS tsunami information statement (no active tsunami warning).',
  });
  assert.deepEqual(scoreTsunami({ title: 'Tsunami Warning #1', summary: 'Hazardous waves possible' }), {
    impact: 3,
    reach: 3,
    reason: 'Active NOAA/NWS Tsunami Warning with coastal hazard potential.',
  });
  assert.equal(scoreTsunami({ title: 'Tsunami Warning Cancelled', summary: 'No tsunami threat remains' }).impact, 1);
  assert.equal(scoreTsunami({ title: 'Tsunami Warning Update', summary: 'No tsunami danger for coast' }).impact, 1);
  assert.deepEqual(scoreTsunami({ title: 'Tsunami Advisory', summary: 'Strong currents expected' }), {
    impact: 2,
    reach: 3,
    reason: 'Active NOAA/NWS Tsunami Advisory or Watch.',
  });
  assert.equal(scoreTsunami({ title: 'Tsunami Watch', summary: 'Evaluation underway' }).impact, 2);
  assert.equal(scoreTsunami({ title: 'Tsunami Watch', summary: 'No tsunami threat' }).impact, 1);
  assert.equal(scoreTsunami({ title: 'Tsunami Advisory', summary: 'No tsunami danger' }).impact, 1);

  assert.deepEqual(scoreGovUk(), {
    impact: 1,
    reach: 1,
    reason: 'Routine UK departmental update verified via GOV.UK Content API.',
  });
  assert.deepEqual(scoreGovUk({ documentType: 'world_news_story', title: 'Joint note' }), {
    impact: 2,
    reach: 3,
    reason: 'International or cross-border UK government statement verified via GOV.UK Content API.',
  });
  for (const kw of ['sanctions', 'strikes', 'treaty', 'defence', 'emergency', 'security', 'tariff']) {
    assert.equal(scoreGovUk({ documentType: 'guidance', title: `Update on ${kw} policy` }).reach, 3);
  }
  for (const dt of ['press_release', 'news_story', 'government_response', 'oral_statement']) {
    assert.deepEqual(scoreGovUk({ documentType: dt, title: 'National update' }), {
      impact: 2,
      reach: 2,
      reason: 'National UK government policy release verified via GOV.UK Content API.',
    });
  }
});

test('Bundled French lessons provide 12 unique original lessons across all 3 levels', () => {
  assert.equal(BUNDLED_LESSONS.length, 12);
  const ids = new Set(BUNDLED_LESSONS.map((l) => l.id));
  assert.equal(ids.size, 12);
  const levels = new Set(BUNDLED_LESSONS.map((l) => l.level));
  assert.deepEqual(levels, new Set(['beginner', 'intermediate', 'advanced']));
});
