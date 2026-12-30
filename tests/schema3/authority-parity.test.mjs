import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateAuthorityKeyPair,
  signAuthorityStatement,
  verifyAuthorityStatement,
} from '../../src/schema3/authority.mjs';
import { verifyAuthorityWebCrypto } from '../../src/schema3/web-verify.mjs';

const spec = 'OS-1.0-rc8';
const key = generateAuthorityKeyPair('pilot-A_0');
const pins = { [key.keyId]: key.publicKeyRaw.toString('hex') };
const time = (n) => new Date(Date.UTC(2030, 0, 1, 0, 0, n)).toISOString().replace('.000Z', 'Z');
const entry = (n) => ({
  generation: n.toString(16).padStart(32, '0'),
  manifestSha256: 'ab09'.repeat(16),
  issued: time(n),
});
const base = {
  schema: 3,
  spec,
  keyId: key.keyId,
  epoch: 0,
  issued: time(256),
  validUntil: time(256 + 172800),
  epochChainComplete: true,
};
const active = {
  ...base,
  state: 'active',
  currentGeneration: entry(256).generation,
  currentManifestSha256: entry(256).manifestSha256,
  epochChain: [entry(256)],
};
const hold = { ...base, state: 'suspended', epochChain: [], suspensionReason: 'Révision' };
const signed = (obj, k = key) => JSON.stringify(signAuthorityStatement(obj, k.privateKey));
async function check(raw, expected, now = base.issued, keys = pins, options = { expectedSpec: spec }) {
  const native = verifyAuthorityStatement(
    raw,
    Object.fromEntries(Object.entries(keys).map(([id, hex]) => [id, Buffer.from(hex, 'hex')])),
    now,
    options,
  );
  const web = await verifyAuthorityWebCrypto(raw, keys, now, options);
  for (const result of [web, native]) {
    if (expected === true) {
      assert.deepEqual(result, {
        ok: true,
        statement: JSON.parse(raw),
        issuedMs: Date.parse(base.issued),
        validUntilMs: Date.parse(base.validUntil),
      });
    } else {
      assert.equal(result.ok, false, String(expected));
      const nativeDiagnostic = {
        skew: /Device clock precedes AuthorityStatement.issued by >5 minutes/,
        'Unknown pinned': /Unknown AuthorityStatement keyId:/,
      };
      assert.match(result.error, result === native ? (nativeDiagnostic[expected.source] ?? expected) : expected);
      assert.equal(result.unknownTime, expected.source.includes('skew') ? true : undefined);
    }
  }
}

test('P2-65: signed state and timestamp boundaries agree between Node and Web Crypto', async () => {
  for (const obj of [active, hold]) {
    const raw = signed(obj);
    await check(raw, true, time(-44));
    await check(raw, /skew/, time(-45));
    await check(raw, true, time(256 + 172799));
    await check(raw, /expired/, base.validUntil);
    await check(raw, /UTC/, '2030-02-30T00:00:00Z');
    await check(raw, /spec mismatch/, base.issued, pins, { expectedSpec: 'other' });
    const atLimit = raw + ' '.repeat(64000 - Buffer.byteLength(raw));
    assert.equal(Buffer.byteLength(atLimit), 64000);
    await check(atLimit, true);
    await check(atLimit + ' ', /byte cap/);
    for (const [patch, error] of [
      [{ schema: 2 }, /schema must/],
      [{ state: 'unknown' }, /state/],
      [{ extra: true }, /keys/],
      [{ spec: 'a'.repeat(65) }, /spec/],
      [{ spec: ' x' }, /spec/],
      [{ spec: null }, /spec/],
      [{ keyId: 'bad id' }, /keyId/],
      [{ keyId: 42 }, /keyId/],
      [{ epoch: -1 }, /epoch/],
      [{ epoch: 0.1 }, /epoch/],
      [{ epoch: 2147483648 }, /epoch/],
      [{ issued: null }, /UTC/],
      [{ issued: '2030-02-29T00:00:00Z' }, /UTC/],
      [{ validUntil: '2030-01-03T00:04:16.000Z' }, /UTC/],
      [{ validUntil: base.issued }, /48h/],
      [{ validUntil: time(256 + 172801) }, /48h/],
      [{ epochChainComplete: 1 }, /boolean/],
      [{ epochChain: null }, /array/],
      [{ epochChainComplete: false }, /requires len/],
    ])
      await check(signed({ ...obj, ...patch }), error);
    await check(signed({ ...obj, epoch: 2147483647 }), true);
  }
});

test('P2-65: signed chain ordering, completeness, field types and terminal links', async () => {
  const chain = Array.from({ length: 256 }, (_, i) => entry(i + 1));
  for (const obj of [hold, active]) {
    for (const epochChainComplete of [false, true])
      await check(signed({ ...obj, epochChain: chain, epochChainComplete }), true);
    for (const [epochChain, error] of [
      [[entry(0), ...chain], /array/],
      [[null], /entry keys/],
      [[[]], /entry keys/],
      [[{ ...entry(256), unknown: 0 }], /entry keys/],
      [[{ ...entry(256), generation: 'A'.repeat(32) }], /generation/],
      [[{ ...entry(256), generation: null }], /generation/],
      [[{ ...entry(256), manifestSha256: '0'.repeat(63) }], /manifestSha256/],
      [[{ ...entry(256), manifestSha256: 0 }], /manifestSha256/],
      [[{ ...entry(256), issued: 'yesterday' }], /timestamp/],
      [[{ ...entry(255), issued: time(256) }, entry(256)], /timestamp/],
      [[entry(257), entry(256)], /timestamp/],
      [[{ ...entry(256), issued: time(255) }, entry(256)], /duplicate/],
      [[{ ...entry(256), issued: time(257) }], /exceeds/],
    ])
      await check(signed({ ...obj, epochChain }), error);
    await check(signed({ ...obj, epochChain: chain.slice(1), epochChainComplete: false }), /requires len/);
  }
  for (const [patch, error] of [
    [{ epochChain: [] }, /nonempty/],
    [{ currentGeneration: 0 }, /currentGeneration/],
    [{ currentGeneration: '0'.repeat(33) }, /currentGeneration/],
    [{ currentManifestSha256: 0 }, /currentManifestSha256/],
    [{ currentManifestSha256: 'G'.repeat(64) }, /currentManifestSha256/],
    [{ currentGeneration: entry(1).generation }, /terminal entry/],
    [{ currentManifestSha256: 'b'.repeat(64) }, /terminal entry/],
  ])
    await check(signed({ ...active, ...patch }), error);
  for (const suspensionReason of ['', null, ' x', 'x ', 'x'.repeat(501), 'x\u001fy', 'x\u007fy', 'x\u009fy']) {
    await check(signed({ ...hold, suspensionReason }), /suspensionReason/);
  }
  await check(signed({ ...hold, suspensionReason: 'a'.repeat(500) }), true);
});

test('Rotation accepts overlapping pins and rejects retired and wrong keys before clock checks', async () => {
  const next = generateAuthorityKeyPair('b'.repeat(64));
  const newPins = { [next.keyId]: next.publicKeyRaw.toString('hex') };
  const both = { ...pins, ...newPins };
  const oldRaw = signed(active);
  const newRaw = signed({ ...active, keyId: next.keyId }, next);
  await check(oldRaw, true, base.issued, both);
  await check(newRaw, true, base.issued, both);
  await check(newRaw, true, base.issued, newPins);
  await check(oldRaw, /Unknown pinned/, base.issued, newPins);
  await check(newRaw, /Unknown pinned/, base.issued, pins);
  await check(oldRaw, /verification failed/, time(-45), { [key.keyId]: newPins[next.keyId] });
  await check(JSON.stringify({ ...JSON.parse(oldRaw), signature: 'a'.repeat(86) }), /canonical/);
});
