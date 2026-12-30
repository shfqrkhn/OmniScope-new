import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEcccCapXml } from '../../publisher/adapters/eccc-cap.mjs';
import { parseTsunamiAtomXml } from '../../publisher/adapters/tsunami-atom.mjs';

const atom = (summary) =>
  `<feed><entry><id>urn:t:1</id><title>T</title><updated>2030-01-01T10:00:00Z</updated><summary type="html">${summary}</summary><link rel="alternate" href="https://www.tsunami.gov/events/a.txt"/></entry></feed>`;

const cap = (description, areaDesc) =>
  `<alert><identifier>x1</identifier><sender>fixture.invalid</sender><sent>2030-01-01T10:00:00Z</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><language>en-CA</language><event>Tornado</event><description>${description}</description><expires>2030-01-01T16:00:00Z</expires><area><areaDesc>${areaDesc}</areaDesc></area></info></alert>`;

test('escaped comparison signs do not delete the words between them', () => {
  const res = parseTsunamiAtomXml(atom('Waves &lt;0.3 m at buoys. Tsunami Warning in effect; runup &gt;1 m.'));
  assert.equal(res.report.summary, 'Waves less than 0.3 m at buoys. Tsunami Warning in effect; runup more than 1 m.');
});

test('a tab in CAP text does not drop the alert', () => {
  const res = parseEcccCapXml(cap('Hazards:\n\tLarge hail.', 'Montreal'), { url: 'https://fixture.invalid/a.cap' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.report.verbatimAlert, 'Hazards:\n Large hail.');
});

test('an unlisted area falls back to the fetched province, not the uncovered nation', () => {
  const xml = cap('Tornado.', 'Island of Montreal');
  const url = 'https://fixture.invalid/a.cap';
  assert.deepEqual(parseEcccCapXml(xml, { url, fallbackAreaId: 'CA_QC' }).report.areaIds, ['CA_QC']);
  assert.deepEqual(parseEcccCapXml(xml, { url }).report.areaIds, ['CA']);
  const two = xml.replace('</area>', '</area><area><areaDesc>Laval area</areaDesc></area>');
  assert.deepEqual(parseEcccCapXml(two, { url, fallbackAreaId: 'CA_QC' }).report.areaIds, ['CA_QC']);
});

test('numeric character references and CDATA reach the alert text as written', () => {
  const xml = cap('Vents &#224; 90 km/h &#x2014; <![CDATA[rafales < 100 & grêle]]>', 'Montr&#233;al');
  const res = parseEcccCapXml(xml, { url: 'https://fixture.invalid/a.cap', fallbackAreaId: 'CA_QC' });
  assert.equal(res.report.verbatimAlert, 'Vents à 90 km/h — rafales < 100 & grêle');
  assert.deepEqual(res.report.areaIds, ['CA_QC_MTL']);
});

test('an escaped reference stays escaped text, and an unclosed CDATA section is rejected', () => {
  const opts = { url: 'https://fixture.invalid/a.cap' };
  assert.equal(parseEcccCapXml(cap('&amp;#224;', 'x'), opts).report.verbatimAlert, '&#224;');
  assert.equal(parseEcccCapXml(cap('<![CDATA[cut', 'x'), opts).ok, false);
});
