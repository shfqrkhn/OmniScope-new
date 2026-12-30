// H2: the sentence a person reads holds no pipe separators or raw timestamps.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEcccCapXml } from '../../publisher/adapters/eccc-cap.mjs';

test('ECCC summary is a readable sentence', () => {
  const xml = `<?xml version="1.0"?><alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><identifier>t1</identifier><sender>s</sender><sent>2030-01-01T10:00:00-00:00</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><language>en-CA</language><event>wind</event><headline>Wind warning in effect</headline><severity>Severe</severity><urgency>Expected</urgency><effective>2030-01-01T10:00:00-00:00</effective><expires>2030-01-01T18:00:00-00:00</expires><area><areaDesc>Montreal</areaDesc></area></info></alert>`;
  const res = parseEcccCapXml(xml, { retrieved: '2030-01-01T10:05:00Z', url: 'https://dd.weather.gc.ca/a.cap' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.report.summary, 'Wind warning in effect for Montreal. Issued by ECCC (MSC).');
});
