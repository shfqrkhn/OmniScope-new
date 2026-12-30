import test from 'node:test';
import assert from 'node:assert/strict';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { verifyAuthorityWebCrypto, sha256HexWeb } from '../../src/schema3/web-verify.mjs';
import { parseTsunamiAtomXml } from '../../publisher/adapters/tsunami-atom.mjs';

test('Browser-portable Web Crypto API verifies Node-signed Ed25519 AuthorityStatement identically and rejects tampering', async () => {
  const kp = generateAuthorityKeyPair('web_k1');
  const mHash = await sha256HexWeb('{"schema":3}');
  const gen = '00000000000000000000000000000001';
  const signed = signAuthorityStatement({
    schema: 3, spec: 'OS-1.0-rc8', keyId: kp.keyId, epoch: 0, state: 'active',
    issued: '2030-01-01T11:00:00Z', validUntil: '2030-01-02T11:00:00Z',
    currentGeneration: gen, currentManifestSha256: mHash,
    epochChainComplete: true, epochChain: [{ generation: gen, manifestSha256: mHash, issued: '2030-01-01T11:00:00Z' }],
  }, kp.privateKey);

  const pinnedHex = { [kp.keyId]: kp.publicKeyRaw.toString('hex') };
  const ok = await verifyAuthorityWebCrypto(JSON.stringify(signed), pinnedHex, '2030-01-01T12:00:00Z');
  assert.equal(ok.ok, true, ok.error);

  const bad = await verifyAuthorityWebCrypto(JSON.stringify({ ...signed, epoch: 2 }), pinnedHex, '2030-01-01T12:00:00Z');
  assert.equal(bad.ok, false);
});

test('PTWC/NTWC Tsunami Atom adapter strips XHTML markup, rejects XXE, and validates clean HTTPS tsunami.gov links', () => {
  const sample = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <author><name>NWS PACIFIC TSUNAMI WARNING CENTER HONOLULU HI</name></author>
    <entry>
      <id>urn:uuid:cbb952ca-7db4-409b-9d1b-74fb5368f0f5</id>
      <title>ABOUT 16 MILES EAST OF GUGUAN</title>
      <updated>2030-01-01T10:00:00Z</updated>
      <summary type="xhtml"><div><strong>Category:</strong> Information<br/><b>Note:</b> No tsunami threat.</div></summary>
      <link rel="alternate" href="https://www.tsunami.gov/events/PHEB/2030/01/01/1/WEGM42.txt " />
    </entry>
  </feed>`;

  const res = parseTsunamiAtomXml(sample, { retrieved: '2030-01-01T10:05:00Z' });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.report.url, 'https://www.tsunami.gov/events/PHEB/2030/01/01/1/WEGM42.txt');
  assert.equal(res.report.summary.includes('<'), false);
  assert.match(res.report.summary, /No tsunami threat/);

  const xxe = `<!DOCTYPE feed [<!ENTITY a "b">]><feed><entry><id>x</id></entry></feed>`;
  assert.equal(parseTsunamiAtomXml(xxe).ok, false);
});
