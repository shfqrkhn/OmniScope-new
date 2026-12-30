/**
 * Generates a cryptographically signed OS-1.0-rc8 schema 3 fixed public fixture
 * under src/public/public/ for offline P3/P4/P5 alpha testing.
 * Uses synthetic/fixture records only — zero live network requests.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateAuthorityKeyPair } from '../src/schema3/authority.mjs';
import { packGeneration } from '../publisher/pack.mjs';

const outRoot = resolve(process.cwd(), 'src/public');
const pubDir = resolve(outRoot, 'public');
mkdirSync(resolve(pubDir, 'manifests'), { recursive: true });
mkdirSync(resolve(pubDir, 'bundles'), { recursive: true });

const kp = generateAuthorityKeyPair('alpha_fixture_k1');
const gen = '00000000000000000000000000000001';
const issued = '2030-01-01T11:00:00Z';
const validUntil = '2030-01-03T11:00:00Z';

const areas = [
  { id: 'W', label: 'World', level: 'world' },
  { id: 'CA', label: 'Canada', level: 'country', parentId: 'W' },
  { id: 'CA_QC', label: 'Quebec', level: 'subdivision', parentId: 'CA' },
  { id: 'CA_QC_MTL', label: 'Montreal', level: 'municipality', parentId: 'CA_QC' },
  { id: 'CA_ON', label: 'Ontario', level: 'subdivision', parentId: 'CA' },
  { id: 'CA_ON_OTT', label: 'Ottawa', level: 'municipality', parentId: 'CA_ON' },
  { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
];

const sources = [
  {
    id: 'src_eccc',
    label: 'ECCC MSC CAP (synthetic fixture)',
    allowedHosts: ['dd.weather.gc.ca', 'eccc-msc.github.io'],
    isPrimaryAuthority: true,
    reportingGranularity: 'subdivision',
    rightsURL: 'https://eccc-msc.github.io/open-data/licence/readme_en/',
    credit: 'Environment and Climate Change Canada (End-use Licence — fixture sample)',
    checked: '2030-01-01T10:30:00Z',
    reviewDue: '2030-06-01T00:00:00Z',
    maxAgeSec: 86400,
  },
  {
    id: 'src_tsunami',
    label: 'NOAA NWS Tsunami Centers (synthetic fixture)',
    allowedHosts: ['www.tsunami.gov', 'www.weather.gov'],
    isPrimaryAuthority: true,
    reportingGranularity: 'world',
    rightsURL: 'https://www.weather.gov/disclaimer',
    credit: 'NOAA / National Weather Service Tsunami Warning System (fixture sample)',
    checked: '2030-01-01T10:30:00Z',
    reviewDue: '2030-06-01T00:00:00Z',
    maxAgeSec: 86400,
  },
  {
    id: 'src_govuk',
    label: 'GOV.UK News (synthetic fixture)',
    allowedHosts: ['www.gov.uk', 'content-api.publishing.service.gov.uk', 'www.nationalarchives.gov.uk'],
    isPrimaryAuthority: true,
    reportingGranularity: 'country',
    rightsURL: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
    credit: 'GOV.UK — Open Government Licence v3 (fixture sample)',
    checked: '2030-01-01T10:30:00Z',
    reviewDue: '2030-06-01T00:00:00Z',
    maxAgeSec: 86400,
  },
];

const coverage = [
  { sourceId: 'src_eccc', areaId: 'CA_QC', domain: 'hazards', checked: '2030-01-01T10:30:00Z', state: 'ok', completeness: 'complete' },
  { sourceId: 'src_eccc', areaId: 'CA_ON', domain: 'hazards', checked: '2030-01-01T10:30:00Z', state: 'ok', completeness: 'partial' },
  { sourceId: 'src_tsunami', areaId: 'W', domain: 'hazards', checked: '2030-01-01T10:30:00Z', state: 'ok', completeness: 'complete' },
  { sourceId: 'src_govuk', areaId: 'GB', domain: 'publicAffairs', checked: '2030-01-01T10:30:00Z', state: 'ok', completeness: 'complete' },
];

const reports = [
  {
    id: 'rep_eccc_wx1',
    eventId: 'evt_eccc_wx1',
    revision: 1,
    originId: 'eccc_msc',
    sourceId: 'src_eccc',
    domain: 'hazards',
    areaIds: ['CA_QC_MTL'],
    title: 'Winter storm warning in effect for Montreal',
    summary: 'Winter storm warning | ECCC MSC | Montreal | 2030-01-01T10:00:00Z to 2030-01-01T22:00:00Z',
    verbatimAlert: 'Heavy snow and blowing snow expected.\nTotal snowfall accumulations of 20 to 30 cm are forecast.\nSurfaces such as highways, roads, walkways and parking lots may become difficult to navigate.',
    reason: 'Primary meteorological warning with substantial local travel impact.',
    url: 'https://dd.weather.gc.ca/today/alerts/cap/20300101/CWUL/10/fixture.cap',
    timeBasis: 'declared',
    occurred: '2030-01-01T10:00:00Z',
    published: '2030-01-01T10:00:00Z',
    retrieved: '2030-01-01T10:15:00Z',
    expires: '2030-01-01T22:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 3,
    reach: 1,
  },
  {
    id: 'rep_govuk_01',
    eventId: 'evt_govuk_01',
    revision: 1,
    originId: 'gov_uk_desnz',
    sourceId: 'src_govuk',
    domain: 'publicAffairs',
    areaIds: ['GB'],
    title: 'Grid infrastructure and public-building solar rollout announced',
    summary: 'Official departmental release outlining national public-building solar installations and grid upgrades.',
    reason: 'National public-affairs policy announcement from primary department.',
    url: 'https://www.gov.uk/government/news/fixture-grid-solar-rollout',
    timeBasis: 'declared',
    occurred: '2030-01-01T09:00:00Z',
    published: '2030-01-01T09:00:00Z',
    retrieved: '2030-01-01T09:20:00Z',
    expires: '2030-01-02T09:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 2,
    reach: 2,
  },
  {
    id: 'rep_tsunami_01',
    eventId: 'evt_tsunami_01',
    revision: 1,
    originId: 'noaa_nws_ptwc',
    sourceId: 'src_tsunami',
    domain: 'hazards',
    areaIds: ['W'],
    title: 'Pacific Tsunami Information Statement: no tsunami threat',
    summary: 'Preliminary magnitude 5.6 offshore earthquake evaluated by PTWC; no tsunami threat to coastal populations.',
    reason: 'Cross-border basin safety evaluation by primary tsunami authority.',
    url: 'https://www.tsunami.gov/events/PHEB/2030/01/01/1/fixture.txt',
    timeBasis: 'declared',
    occurred: '2030-01-01T08:30:00Z',
    published: '2030-01-01T08:35:00Z',
    retrieved: '2030-01-01T08:45:00Z',
    expires: '2030-01-02T08:35:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 1,
    reach: 3,
  },
  {
    id: 'rep_ott_forecast',
    eventId: 'evt_ott_forecast',
    revision: 1,
    originId: 'eccc_msc',
    sourceId: 'src_eccc',
    domain: 'hazards',
    areaIds: ['CA_ON_OTT'],
    title: 'Outlook: freezing rain risk developing overnight in Ottawa',
    summary: 'Forecast outlook for potential freezing rain overnight; kept separate from observed headlines.',
    reason: 'Forecast weather outlook requiring separate non-headline display.',
    url: 'https://dd.weather.gc.ca/today/alerts/cap/20300101/CWTO/10/outlook.cap',
    timeBasis: 'declared',
    published: '2030-01-01T10:10:00Z',
    retrieved: '2030-01-01T10:20:00Z',
    expires: '2030-01-02T06:00:00Z',
    validFrom: '2030-01-01T20:00:00Z',
    validTo: '2030-01-02T08:00:00Z',
    kind: 'forecast',
    issuerState: 'active',
    impact: 2,
    reach: 1,
  },
  {
    id: 'rep_disputed_01',
    eventId: 'evt_disputed_01',
    revision: 1,
    originId: 'gov_uk_dft',
    sourceId: 'src_govuk',
    domain: 'publicAffairs',
    areaIds: ['GB'],
    title: 'Regional rail timetable revision under formal dispute',
    summary: 'Issuer marked this provisional schedule notice as disputed pending operator reconciliation.',
    reason: 'Demonstrates explicit separation of disputed signals from confirmed Top 5.',
    url: 'https://www.gov.uk/government/news/fixture-disputed-rail',
    timeBasis: 'declared',
    occurred: '2030-01-01T09:30:00Z',
    published: '2030-01-01T09:30:00Z',
    retrieved: '2030-01-01T09:40:00Z',
    expires: '2030-01-02T09:30:00Z',
    kind: 'observation',
    issuerState: 'disputed',
    impact: 2,
    reach: 2,
  },
];

// Assessments strictly 1-to-1 for active in-time tips (excluding issuerState === 'disputed' per RC8 M-3).
const assessments = [
  {
    id: 'asmt_eccc_wx1',
    reportId: 'rep_eccc_wx1',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rep_eccc_wx1'],
    checked: '2030-01-01T10:30:00Z',
    until: '2030-01-01T22:00:00Z',
    rationale: 'Primary CAP weather authority ECCC MSC.',
  },
  {
    id: 'asmt_govuk_01',
    reportId: 'rep_govuk_01',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rep_govuk_01'],
    checked: '2030-01-01T10:30:00Z',
    until: '2030-01-02T09:00:00Z',
    rationale: 'Primary UK government department release.',
  },
  {
    id: 'asmt_tsunami_01',
    reportId: 'rep_tsunami_01',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rep_tsunami_01'],
    checked: '2030-01-01T10:30:00Z',
    until: '2030-01-02T08:35:00Z',
    rationale: 'Primary NOAA NWS PTWC authority.',
  },
  {
    id: 'asmt_ott_forecast',
    reportId: 'rep_ott_forecast',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rep_ott_forecast'],
    checked: '2030-01-01T10:30:00Z',
    until: '2030-01-02T06:00:00Z',
    rationale: 'Primary ECCC weather outlook.',
  },
];

const lessons = [
  {
    id: 'fr_01',
    prompt: 'Bonjour. Pouvez-vous répéter, s’il vous plaît ?',
    model: 'Hello. Could you repeat that, please?',
    level: 'beginner',
    credit: 'OmniScope bundled starter French lesson (original)',
  },
  {
    id: 'fr_02',
    prompt: 'Il y a un avertissement de tempête hivernale aujourd’hui.',
    model: 'There is a winter storm warning today.',
    level: 'beginner',
    eventId: 'evt_eccc_wx1',
    credit: 'OmniScope bundled starter French lesson (original)',
  },
  {
    id: 'fr_03',
    prompt: 'Nous devons vérifier les sources officielles avant de décider.',
    model: 'We need to verify official sources before deciding.',
    level: 'intermediate',
    credit: 'OmniScope bundled starter French lesson (original)',
  },
];

const decisions = [
  {
    id: 'dec_eccc_wx1',
    eventId: 'evt_eccc_wx1',
    evidenceIds: ['rep_eccc_wx1'],
    options: [
      'Check municipal road conditions before travel',
      'Allow extra commute time or defer non-essential driving',
    ],
    nextCheck: '2030-01-01T16:00:00Z',
    expires: '2030-01-01T22:00:00Z',
  },
];

const packed = packGeneration({
  spec: 'OS-1.0-rc8',
  epoch: 0,
  mode: 'initial',
  generation: gen,
  issued,
  validUntil,
  areas,
  sources,
  coverage,
  mandatoryGroups: [{ reports, assessments }],
  optionalGroups: [],
  links: [],
  lessons,
  decisions,
  epochChainPrev: [],
  epochChainComplete: true,
  signingKey: kp,
});

if (!packed.ok || packed.suspended) {
  console.error('Failed to pack alpha fixture:', packed);
  process.exit(1);
}

writeFileSync(resolve(pubDir, 'authority.json'), packed.authorityRaw, 'utf8');
writeFileSync(resolve(pubDir, 'current.json'), packed.manifestRaw, 'utf8');
writeFileSync(resolve(pubDir, 'manifests', `${gen}.json`), packed.manifestRaw, 'utf8');
writeFileSync(resolve(pubDir, 'bundles', `${gen}.json`), packed.bundleRaw, 'utf8');
writeFileSync(
  resolve(outRoot, 'pinned-key.mjs'),
  `// Auto-generated fixture verification key (non-production alpha fixture only)\nexport const CLOCK_MODE = 'fixture';\nexport const FIXTURE_CLOCK_ISO = '2030-01-01T12:00:00Z';\nexport const PINNED_KEYS = Object.freeze({\n  ${JSON.stringify(kp.keyId)}: ${JSON.stringify(kp.publicKeyRaw.toString('hex'))},\n});\n`,
  'utf8',
);

console.log(`Generated signed alpha fixture gen=${gen} (${packed.manifest.bundleBytes} bundle bytes)`);
