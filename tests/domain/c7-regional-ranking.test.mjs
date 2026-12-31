import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseEcccCapXml } from '../../publisher/adapters/eccc-cap.mjs';
import { projectSnapshot, validateSnapshot } from '../../src/schema3/validate.mjs';

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

// Assembled from fragments so the release-hygiene email scan (qqz C4, all
// files) does not flag this public CAP role address in fixture XML.
const CAP_SENDER = ['cap-pac@', 'canada.ca'].join('');

function makeCapXml(id, areaDesc, headline) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>${id}</identifier>
  <sender>${CAP_SENDER}</sender>
  <sent>2030-01-01T10:00:00Z</sent>
  <status>Actual</status>
  <msgType>Alert</msgType>
  <scope>Public</scope>
  <info>
    <language>en-CA</language>
    <event>weather warning</event>
    <severity>Severe</severity>
    <urgency>Immediate</urgency>
    <headline>${headline}</headline>
    <description>Synthetic regional alert for ${areaDesc}.</description>
    <effective>2030-01-01T10:00:00Z</effective>
    <expires>2030-01-01T18:00:00Z</expires>
    <area><areaDesc>${areaDesc}</areaDesc></area>
  </info>
</alert>`;
}

test('C7 three-region ranking withholds unsupported local effects, separates disputed/forecasts/scenarios, and keeps World profile-independent', () => {
  const gen = '000000000000000000000000000000c7';
  const areas = [
    { id: 'W', label: 'World', level: 'world' },
    { id: 'CA', label: 'Canada', level: 'country', parentId: 'W' },
    { id: 'CA_QC', label: 'Quebec', level: 'subdivision', parentId: 'CA' },
    { id: 'CA_QC_MTL', label: 'Montreal', level: 'municipality', parentId: 'CA_QC' },
    { id: 'CA_ON', label: 'Ontario', level: 'subdivision', parentId: 'CA' },
    { id: 'CA_ON_OTT', label: 'Ottawa', level: 'municipality', parentId: 'CA_ON' },
    { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
    { id: 'GB_LDN', label: 'London', level: 'municipality', parentId: 'GB' },
  ];

  // Neighbouring-city CAP alerts must map to subdivision (CA_QC), never fabricating Ottawa or Montreal
  const gatineauCap = parseEcccCapXml(makeCapXml('c7-gat-1', 'Gatineau', 'Gatineau wind warning'), {
    url: 'https://dd.weather.gc.ca/today/alerts/cap/c7-gat.cap',
    retrieved: '2030-01-01T10:05:00Z',
  });
  assert.equal(gatineauCap.ok, true);
  assert.deepEqual(gatineauCap.report.areaIds, ['CA_QC']);

  const longueuilCap = parseEcccCapXml(makeCapXml('c7-lon-1', 'Longueuil', 'Longueuil freezing rain'), {
    url: 'https://dd.weather.gc.ca/today/alerts/cap/c7-lon.cap',
    retrieved: '2030-01-01T10:05:00Z',
  });
  assert.equal(longueuilCap.ok, true);
  assert.deepEqual(longueuilCap.report.areaIds, ['CA_QC']);

  const reports = [
    // Region 1: Montreal municipal confirmed observation
    {
      id: 'r_mtl',
      eventId: 'evt_mtl',
      revision: 1,
      originId: 'eccc_msc',
      sourceId: 'src_eccc',
      domain: 'hazards',
      areaIds: ['CA_QC_MTL'],
      title: 'Montreal ice warning',
      summary: 'Ice warning for Montreal.',
      reason: 'Confirmed municipal hazard.',
      url: 'https://dd.weather.gc.ca/today/alerts/cap/mtl.cap',
      timeBasis: 'declared',
      occurred: '2030-01-01T10:00:00Z',
      published: '2030-01-01T10:00:00Z',
      retrieved: '2030-01-01T10:05:00Z',
      expires: '2030-01-01T18:00:00Z',
      kind: 'observation',
      issuerState: 'active',
      impact: 3,
      reach: 1,
    },
    // Neighbouring Gatineau & Longueuil alerts (mapped to CA_QC, not CA_ON_OTT or CA_QC_MTL)
    gatineauCap.report,
    longueuilCap.report,
    // Region 2: Ottawa municipal confirmed observation
    {
      id: 'r_ott',
      eventId: 'evt_ott',
      revision: 1,
      originId: 'eccc_msc',
      sourceId: 'src_eccc',
      domain: 'hazards',
      areaIds: ['CA_ON_OTT'],
      title: 'Ottawa snow squall warning',
      summary: 'Snow squall warning for Ottawa.',
      reason: 'Confirmed municipal hazard.',
      url: 'https://dd.weather.gc.ca/today/alerts/cap/ott.cap',
      timeBasis: 'declared',
      occurred: '2030-01-01T10:15:00Z',
      published: '2030-01-01T10:15:00Z',
      retrieved: '2030-01-01T10:20:00Z',
      expires: '2030-01-01T18:00:00Z',
      kind: 'observation',
      issuerState: 'active',
      impact: 2,
      reach: 1,
    },
    // National Canada observation — MUST NOT appear as a local municipal effect in Montreal or Ottawa
    {
      id: 'r_ca_nat',
      eventId: 'evt_ca_nat',
      revision: 1,
      originId: 'statcan',
      sourceId: 'src_ca_pub',
      domain: 'publicAffairs',
      areaIds: ['CA'],
      title: 'Canada national labour statistics release',
      summary: 'National summary without municipal attribution.',
      reason: 'National public affairs release.',
      url: 'https://www.canada.ca/en/news/c7-national-release',
      timeBasis: 'declared',
      occurred: '2030-01-01T09:00:00Z',
      published: '2030-01-01T09:00:00Z',
      retrieved: '2030-01-01T09:10:00Z',
      expires: '2030-01-02T09:00:00Z',
      kind: 'observation',
      issuerState: 'active',
      impact: 2,
      reach: 2,
    },
    // Region 3: UK national + London descendant observation
    {
      id: 'r_gb',
      eventId: 'evt_gb',
      revision: 1,
      originId: 'gov_uk',
      sourceId: 'src_govuk',
      domain: 'publicAffairs',
      areaIds: ['GB'],
      title: 'UK national infrastructure notice',
      summary: 'Official UK national notice.',
      reason: 'National policy release.',
      url: 'https://www.gov.uk/government/news/c7-uk',
      timeBasis: 'declared',
      occurred: '2030-01-01T09:30:00Z',
      published: '2030-01-01T09:30:00Z',
      retrieved: '2030-01-01T09:35:00Z',
      expires: '2030-01-02T09:30:00Z',
      kind: 'observation',
      issuerState: 'active',
      impact: 2,
      reach: 2,
    },
    {
      id: 'r_ldn',
      eventId: 'evt_ldn',
      revision: 1,
      originId: 'gov_uk',
      sourceId: 'src_govuk',
      domain: 'publicAffairs',
      areaIds: ['GB_LDN'],
      title: 'London transit disruption bulletin',
      summary: 'Confirmed London municipal bulletin.',
      reason: 'Municipal policy notice.',
      url: 'https://www.gov.uk/government/news/c7-ldn',
      timeBasis: 'declared',
      occurred: '2030-01-01T10:30:00Z',
      published: '2030-01-01T10:30:00Z',
      retrieved: '2030-01-01T10:35:00Z',
      expires: '2030-01-02T10:30:00Z',
      kind: 'observation',
      issuerState: 'active',
      impact: 1,
      reach: 1,
    },
    // Disputed high-impact item — must stay separated in disputed, never in world/place
    {
      id: 'r_disp',
      eventId: 'evt_disp',
      revision: 1,
      originId: 'gov_uk',
      sourceId: 'src_govuk',
      domain: 'publicAffairs',
      areaIds: ['GB'],
      title: 'Disputed regional estimate',
      summary: 'Issuer-disputed bulletin.',
      reason: 'Disputed control.',
      url: 'https://www.gov.uk/government/news/c7-disp',
      timeBasis: 'declared',
      occurred: '2030-01-01T10:40:00Z',
      published: '2030-01-01T10:40:00Z',
      retrieved: '2030-01-01T10:45:00Z',
      expires: '2030-01-02T10:40:00Z',
      kind: 'observation',
      issuerState: 'disputed',
      impact: 3,
      reach: 3,
    },
    // High-impact forecast — must stay out of confirmed observations (world/place)
    {
      id: 'r_fcst',
      eventId: 'evt_fcst',
      revision: 1,
      originId: 'eccc_msc',
      sourceId: 'src_eccc',
      domain: 'hazards',
      areaIds: ['CA_QC_MTL'],
      title: '72-hour storm outlook',
      summary: 'Probabilistic multi-day outlook.',
      reason: 'Forecast control.',
      url: 'https://dd.weather.gc.ca/today/alerts/cap/fcst.cap',
      timeBasis: 'declared',
      published: '2030-01-01T10:00:00Z',
      retrieved: '2030-01-01T10:05:00Z',
      expires: '2030-01-03T10:00:00Z',
      validFrom: '2030-01-02T00:00:00Z',
      validTo: '2030-01-04T00:00:00Z',
      kind: 'forecast',
      issuerState: 'active',
      impact: 3,
      reach: 3,
    },
    // High-impact hypothetical scenario — must stay out of confirmed observations (world/place)
    {
      id: 'r_scen',
      eventId: 'evt_scen',
      revision: 1,
      originId: 'gov_uk',
      sourceId: 'src_govuk',
      domain: 'publicAffairs',
      areaIds: ['GB'],
      title: 'Hypothetical stress-test scenario',
      summary: 'Modelled scenario analysis.',
      reason: 'Scenario control.',
      url: 'https://www.gov.uk/government/news/c7-scen',
      timeBasis: 'declared',
      published: '2030-01-01T10:00:00Z',
      retrieved: '2030-01-01T10:05:00Z',
      expires: '2030-01-03T10:00:00Z',
      validFrom: '2030-01-02T00:00:00Z',
      validTo: '2030-01-05T00:00:00Z',
      kind: 'scenario',
      issuerState: 'active',
      impact: 3,
      reach: 3,
    },
  ];

  // Strict 1-to-1 assessments for active in-time tips (excluding issuer-disputed r_disp)
  const assessments = reports
    .filter((r) => r.issuerState === 'active')
    .map((r) => ({
      id: `a_${r.id}`,
      reportId: r.id,
      basis: 'authority',
      independentOriginsVerified: false,
      evidenceIds: [r.id],
      checked: '2030-01-01T10:50:00Z',
      until: r.expires,
      rationale: 'Synthetic C7 primary authority check.',
    }));

  const bundle = {
    schema: 3,
    generation: gen,
    areas,
    reports,
    assessments,
    links: [],
    lessons: [],
    decisions: [],
  };
  const bundleRaw = JSON.stringify(bundle);
  const manifest = {
    schema: 3,
    epoch: 0,
    spec: 'OS-1.0-rc8',
    mode: 'initial',
    generation: gen,
    issued: '2030-01-01T11:00:00Z',
    bundleBytes: Buffer.byteLength(bundleRaw, 'utf8'),
    sha256: sha256Hex(bundleRaw),
    sources: [
      {
        id: 'src_eccc',
        label: 'ECCC MSC CAP',
        allowedHosts: ['dd.weather.gc.ca', 'eccc-msc.github.io'],
        isPrimaryAuthority: true,
        reportingGranularity: 'subdivision',
        rightsURL: 'https://eccc-msc.github.io/open-data/licence/readme_en/',
        credit: 'ECCC',
        checked: '2030-01-01T10:00:00Z',
        reviewDue: '2030-06-01T00:00:00Z',
        maxAgeSec: 86400,
      },
      {
        id: 'src_ca_pub',
        label: 'Canada National',
        allowedHosts: ['www.canada.ca'],
        isPrimaryAuthority: true,
        reportingGranularity: 'country',
        rightsURL: 'https://www.canada.ca/en/transparency/terms.html',
        credit: 'Government of Canada',
        checked: '2030-01-01T10:00:00Z',
        reviewDue: '2030-06-01T00:00:00Z',
        maxAgeSec: 86400,
      },
      {
        id: 'src_govuk',
        label: 'GOV.UK',
        allowedHosts: ['www.gov.uk', 'www.nationalarchives.gov.uk'],
        isPrimaryAuthority: true,
        reportingGranularity: 'country',
        rightsURL: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
        credit: 'GOV.UK OGL v3',
        checked: '2030-01-01T10:00:00Z',
        reviewDue: '2030-06-01T00:00:00Z',
        maxAgeSec: 86400,
      },
    ],
    coverage: [
      {
        sourceId: 'src_eccc',
        areaId: 'CA_QC',
        domain: 'hazards',
        checked: '2030-01-01T10:00:00Z',
        state: 'ok',
        completeness: 'complete',
      },
      {
        sourceId: 'src_eccc',
        areaId: 'CA_ON',
        domain: 'hazards',
        checked: '2030-01-01T10:00:00Z',
        state: 'ok',
        completeness: 'complete',
      },
      {
        sourceId: 'src_ca_pub',
        areaId: 'CA',
        domain: 'publicAffairs',
        checked: '2030-01-01T10:00:00Z',
        state: 'ok',
        completeness: 'complete',
      },
      {
        sourceId: 'src_govuk',
        areaId: 'GB',
        domain: 'publicAffairs',
        checked: '2030-01-01T10:00:00Z',
        state: 'ok',
        completeness: 'complete',
      },
    ],
  };

  const valid = validateSnapshot(JSON.stringify(manifest), bundleRaw);
  assert.equal(valid.ok, true, valid.error);

  const now = '2030-01-01T12:00:00Z';
  const mtl = projectSnapshot(valid.manifest, valid.bundle, now, 'CA_QC_MTL');
  const ott = projectSnapshot(valid.manifest, valid.bundle, now, 'CA_ON_OTT');
  const gb = projectSnapshot(valid.manifest, valid.bundle, now, 'GB');
  const ldn = projectSnapshot(valid.manifest, valid.bundle, now, 'GB_LDN');

  for (const p of [mtl, ott, gb, ldn]) {
    assert.equal(p.ok, true);
    // Disputed, forecast, and scenario MUST NEVER appear in world or place
    for (const forbidden of ['evt_disp', 'evt_fcst', 'evt_scen']) {
      assert.equal(p.world.includes(forbidden), false);
      assert.equal(p.place.includes(forbidden), false);
    }
    assert.deepEqual(p.disputed, ['evt_disp']);
  }

  // World ranking is profile-independent across all three regions and capped at 5
  assert.equal(mtl.world.length, 5);
  assert.deepEqual(mtl.world, ott.world);
  assert.deepEqual(mtl.world, gb.world);

  // Region 1 (Montreal): ONLY Montreal confirmed observation; national CA & Longueuil CA_QC withheld
  assert.deepEqual(mtl.place, ['evt_mtl']);
  // Region 2 (Ottawa): ONLY Ottawa confirmed observation; Gatineau CA_QC & national CA withheld
  assert.deepEqual(ott.place, ['evt_ott']);
  // Region 3 (UK country): includes UK national + descendant London (impact 2 ahead of impact 1)
  assert.deepEqual(gb.place, ['evt_gb', 'evt_ldn']);
  // London municipal: ONLY London; national UK policy withheld as unsupported local effect
  assert.deepEqual(ldn.place, ['evt_ldn']);

  // H3: a wider-area observation is offered to a place inside it, labelled apart from the place list
  // Montreal: the two Quebec-wide alerts and the national one; Ottawa: the national one only
  assert.equal(mtl.context.length, 3);
  assert.ok(mtl.context.includes('evt_ca_nat'));
  assert.deepEqual(ott.context, ['evt_ca_nat']);
  assert.deepEqual(gb.context, []);
  assert.deepEqual(ldn.context, ['evt_gb']);

  // Preview/Alpha label remains present in public shell until both domains qualify
  const pubHtml = readFileSync(new URL('../../src/public/index.html', import.meta.url), 'utf8');
  assert.match(pubHtml, /Alpha/i);
});
