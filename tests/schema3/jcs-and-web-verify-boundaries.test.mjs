import assert from 'node:assert/strict';
import test from 'node:test';

import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { canonicalizeJcs, parseStrictJson } from '../../src/schema3/jcs.mjs';
import { sha256HexWeb, validateSnapshotWeb, verifyAuthorityWebCrypto } from '../../src/schema3/web-verify.mjs';

test('JCS canonicalizeJcs and parseStrictJson cover all scalar, escape, number, nesting, UTF-8, and error paths', () => {
  assert.equal(canonicalizeJcs(null), 'null');
  assert.equal(canonicalizeJcs(true), 'true');
  assert.equal(canonicalizeJcs(false), 'false');
  assert.equal(canonicalizeJcs(-0), '0');
  assert.equal(canonicalizeJcs(42), '42');
  assert.equal(canonicalizeJcs([1, 'a', null]), '[1,"a",null]');
  assert.equal(canonicalizeJcs({ b: 1, a: 2, u: undefined }), '{"a":2,"b":1}');
  assert.throws(() => canonicalizeJcs(Number.POSITIVE_INFINITY), TypeError);
  assert.throws(() => canonicalizeJcs(Number.NaN), TypeError);
  assert.throws(() => canonicalizeJcs(() => {}), TypeError);

  // parseStrictJson valid cases (string & Uint8Array, whitespace, numbers, escapes, empty containers)
  const enc = new TextEncoder();
  const sample =
    ' \t\r\n{"emptyObj":{},"emptyArr":[],"b":true,"f":false,"n":null,"s":"a\\"b\\\\\\u0041","nums":[0,-0,12,-34,0.5,-1.25,1e2,1E+2,1e-2]} ';
  const pStr = parseStrictJson(sample, 4096);
  assert.equal(pStr.ok, true);
  assert.deepEqual(pStr.value.emptyObj, {});
  assert.deepEqual(pStr.value.emptyArr, []);
  assert.equal(pStr.value.b, true);
  assert.equal(pStr.value.f, false);
  assert.equal(pStr.value.n, null);
  assert.equal(pStr.value.s, 'a"b\\A');
  assert.deepEqual(pStr.value.nums, [0, -0, 12, -34, 0.5, -1.25, 100, 100, 0.01]);

  const u8 = enc.encode('{"ok":1}');
  assert.deepEqual(parseStrictJson(u8, 8), { ok: true, value: { ok: 1 } });
  assert.equal(parseStrictJson(u8, 7).ok, false);
  assert.equal(parseStrictJson(new Uint8Array([0xff, 0xfe]), 16).ok, false);
  assert.equal(parseStrictJson(123, 16).ok, false);
  assert.equal(parseStrictJson(null, 16).ok, false);

  // Malformed JSON edge cases
  const badCases = [
    '',
    '   ',
    '{',
    '[',
    '{"a":1',
    '[1,2',
    '{"a" 1}',
    '{"a":1 "b":2}',
    '[1 2]',
    '{"a":1,"a":2}',
    '{"x":{"k":1,"k":2}}',
    '{"a":1} trailing',
    '"unterminated',
    '"bad\\',
    '"bad\\u12"',
    '"ctrl\x01char"',
    '-',
    '01',
    '1.',
    '1e',
    '1e+',
    '1e9999',
    'tru',
    'fals',
    'nul',
    '['.repeat(66) + ']'.repeat(66),
  ];
  for (const raw of badCases) {
    assert.equal(parseStrictJson(raw, 4096).ok, false, `Expected parse failure for: ${JSON.stringify(raw)}`);
  }
});

test('web-verify verifyAuthorityWebCrypto, sha256HexWeb, and validateSnapshotWeb cover all schema and security guards', async () => {
  const kp = generateAuthorityKeyPair('wv_bound_k1');
  const pinned = { [kp.keyId]: kp.publicKeyRaw.toString('hex') };
  const gen1 = '00000000000000000000000000000001';
  const hash1 = 'a'.repeat(64);
  const hash2 = 'b'.repeat(64);

  const hStr = await sha256HexWeb('abc');
  const hU8 = await sha256HexWeb(new TextEncoder().encode('abc'));
  assert.equal(hStr, hU8);
  assert.equal((await validateSnapshotWeb('{}', 123)).ok, false);

  const makeActive = (overrides = {}) => ({
    schema: 3,
    spec: 'OS-1.0-rc8',
    keyId: kp.keyId,
    epoch: 0,
    state: 'active',
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    currentGeneration: gen1,
    currentManifestSha256: hash1,
    epochChainComplete: true,
    epochChain: [{ generation: gen1, manifestSha256: hash1, issued: '2030-01-01T11:00:00Z' }],
    ...overrides,
  });

  const makeSuspended = (overrides = {}) => ({
    schema: 3,
    spec: 'OS-1.0-rc8',
    keyId: kp.keyId,
    epoch: 0,
    state: 'suspended',
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    epochChainComplete: true,
    epochChain: [],
    suspensionReason: 'Planned maintenance',
    ...overrides,
  });

  const signAndVerify = async (stmt, nowIso = '2030-01-01T12:00:00Z', keys = pinned, opts = {}) => {
    const signed = signAuthorityStatement(stmt, kp.privateKey);
    return verifyAuthorityWebCrypto(JSON.stringify(signed), keys, nowIso, opts);
  };

  // Valid active & valid suspended
  assert.equal(
    (await signAndVerify(makeActive(), '2030-01-01T12:00:00Z', pinned, { expectedSpec: 'OS-1.0-rc8' })).ok,
    true,
  );
  assert.equal((await signAndVerify(makeSuspended())).ok, true);

  // Spec mismatch, clock skew (unknownTime), expiry
  assert.equal(
    (await signAndVerify(makeActive(), '2030-01-01T12:00:00Z', pinned, { expectedSpec: 'OS-9.9' })).ok,
    false,
  );
  const skewed = await signAndVerify(makeActive(), '2030-01-01T10:54:59Z');
  assert.equal(skewed.ok, false);
  assert.equal(skewed.unknownTime, true);
  // Exact 5-minute skew boundary is allowed
  assert.equal((await signAndVerify(makeActive(), '2030-01-01T10:55:00Z')).ok, true);
  // Exact validUntil boundary is expired
  assert.equal((await signAndVerify(makeActive(), '2030-01-03T11:00:00Z')).ok, false);

  // Bad raw / non-object / bad state / extra keys
  assert.equal((await verifyAuthorityWebCrypto('{bad', pinned, '2030-01-01T12:00:00Z')).ok, false);
  assert.equal((await verifyAuthorityWebCrypto('[]', pinned, '2030-01-01T12:00:00Z')).ok, false);
  assert.equal((await verifyAuthorityWebCrypto('{"state":"other"}', pinned, '2030-01-01T12:00:00Z')).ok, false);
  assert.equal((await signAndVerify({ ...makeActive(), extra: 1 })).ok, false);

  // Schema/spec/keyId/epoch/time/window validation failures
  const badStmts = [
    makeActive({ schema: 2 }),
    makeActive({ spec: '  bad  ' }),
    makeActive({ spec: 'bad\x01spec' }),
    makeActive({ keyId: 'bad key!' }),
    makeActive({ epoch: -1 }),
    makeActive({ epoch: 1.5 }),
    makeActive({ issued: '2030-02-30T11:00:00Z' }),
    makeActive({ validUntil: '2030-01-01T11:00:00Z' }), // <= issued
    makeActive({ validUntil: '2030-01-03T11:00:01Z' }), // > 48h
    makeActive({ epochChainComplete: 'yes' }),
    makeActive({ epochChain: 'not-array' }),
    makeActive({ epochChainComplete: false }), // length 1 != 256
    makeActive({ epochChain: [{ generation: gen1, manifestSha256: hash1, issued: '2030-01-01T11:00:00Z', x: 1 }] }),
    makeActive({ epochChain: [{ generation: 'bad', manifestSha256: hash1, issued: '2030-01-01T11:00:00Z' }] }),
    makeActive({ epochChain: [{ generation: gen1, manifestSha256: 'bad', issued: '2030-01-01T11:00:00Z' }] }),
    makeActive({
      epochChain: [
        { generation: gen1, manifestSha256: hash1, issued: '2030-01-01T11:00:00Z' },
        { generation: gen1, manifestSha256: hash2, issued: '2030-01-01T11:01:00Z' },
      ],
    }), // duplicate gen
    makeActive({
      epochChain: [
        { generation: '00000000000000000000000000000002', manifestSha256: hash2, issued: '2030-01-01T11:00:00Z' },
        { generation: gen1, manifestSha256: hash1, issued: '2030-01-01T11:00:00Z' },
      ],
    }), // non-monotonic issued
    makeActive({ currentGeneration: 'bad' }),
    makeActive({ currentManifestSha256: 'bad' }),
    makeActive({ epochChain: [] }),
    makeActive({ currentManifestSha256: hash2 }), // tip mismatch
    makeActive({
      epochChain: [{ generation: gen1, manifestSha256: hash1, issued: '2030-01-01T11:00:01Z' }],
    }), // tip.issued > issued
    makeSuspended({ suspensionReason: '' }),
    makeSuspended({ suspensionReason: 'bad\x07reason' }),
    makeSuspended({ epochChain: [], epochChainComplete: false }),
    makeSuspended({
      epochChain: [{ generation: gen1, manifestSha256: hash1, issued: '2030-01-01T11:00:01Z' }],
    }),
  ];
  for (const s of badStmts) {
    assert.equal((await signAndVerify(s)).ok, false, `Expected failure for statement: ${JSON.stringify(s)}`);
  }

  // Bad signature encoding, unknown key, bad key hex, tampered signature
  const goodSigned = signAuthorityStatement(makeActive(), kp.privateKey);
  assert.equal(
    (
      await verifyAuthorityWebCrypto(
        JSON.stringify({ ...goodSigned, signature: 'short' }),
        pinned,
        '2030-01-01T12:00:00Z',
      )
    ).ok,
    false,
  );
  assert.equal((await verifyAuthorityWebCrypto(JSON.stringify(goodSigned), {}, '2030-01-01T12:00:00Z')).ok, false);
  assert.equal((await verifyAuthorityWebCrypto(JSON.stringify(goodSigned), null, '2030-01-01T12:00:00Z')).ok, false);
  const inheritedKeys = Object.create(pinned);
  assert.equal(
    (await verifyAuthorityWebCrypto(JSON.stringify(goodSigned), inheritedKeys, '2030-01-01T12:00:00Z')).ok,
    false,
  );
  const validHex = pinned[kp.keyId];
  for (const malformedHex of ['not-hex', `0${validHex}`, `${validHex}0`, `x${validHex}`, `${validHex}x`]) {
    assert.equal(
      (await verifyAuthorityWebCrypto(JSON.stringify(goodSigned), { [kp.keyId]: malformedHex }, '2030-01-01T12:00:00Z'))
        .ok,
      false,
    );
  }
  const badSig =
    goodSigned.signature.slice(0, 84) + (goodSigned.signature[84] === 'A' ? 'B' : 'A') + goodSigned.signature[85];
  assert.equal(
    (
      await verifyAuthorityWebCrypto(
        JSON.stringify({ ...goodSigned, signature: badSig }),
        pinned,
        '2030-01-01T12:00:00Z',
      )
    ).ok,
    false,
  );
});

test('Strict JSON preserves every own field through parsing and canonical serialization', () => {
  const raw = '{"__proto__":null,"constructor":1,"nested":{"__proto__":"value"}}';
  const parsed = parseStrictJson(raw, raw.length);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value, JSON.parse(raw));
  assert.equal(canonicalizeJcs(parsed.value), raw);
});

test('Strict JSON checks exact UTF-8 limits, nesting and number boundaries', () => {
  const encoder = new TextEncoder();
  for (const raw of [
    '\r\n\t "été" \t\r\n',
    '0',
    '-0',
    '1',
    '9',
    '90',
    '109',
    '-9.09e+09',
    '1.90E-10',
    '0.0',
    '1e0',
    '9e9',
    '1.9',
    '1.0',
    '0E+0',
    '0E-9',
    '[ true ,false ,null ]',
    '{"a" : [ {}, [] ]}',
    '"\\u0041"',
    '" "',
    '['.repeat(64) + '0' + ']'.repeat(64),
  ]) {
    const bytes = encoder.encode(raw);
    for (const input of [raw, bytes]) {
      assert.deepEqual(parseStrictJson(input, bytes.length), { ok: true, value: JSON.parse(raw) }, raw);
      assert.deepEqual(parseStrictJson(input, bytes.length - 1), { ok: false, error: 'JSON exceeds byte cap' }, raw);
    }
  }
  for (const [raw, reason] of [
    ['-', 'Invalid number'],
    ['/', 'Invalid number'],
    [':', 'Invalid number'],
    ['1.', 'Invalid fraction'],
    ['0./', 'Invalid fraction'],
    ['0.:', 'Invalid fraction'],
    ['1e/', 'Invalid exponent'],
    ['9E:', 'Invalid exponent'],
    ['1e+', 'Invalid exponent'],
    ['0E-', 'Invalid exponent'],
    ['1e309', 'Non-finite number'],
    ['01', 'Trailing characters after JSON value'],
    ['truex', 'Trailing characters after JSON value'],
    ['"\\', 'Unterminated escape'],
    ['"\\u0', 'Truncated unicode escape'],
    ['"\\u1234', 'Unterminated string'],
    ['"\u001f"', 'Unescaped control character in JSON string'],
    ['{"a":1,"\\u0061":2}', 'Duplicate JSON key: a'],
    ['{"a"', 'Expected colon'],
    ['{1:0}', 'Expected string'],
    ['{"a":1', 'Unterminated object'],
    ['{"a":1]', 'Expected comma or }'],
    ['[1}', 'Expected comma or ]'],
    ['[1', 'Unterminated array'],
    ['[', 'Unexpected end of JSON'],
    ['['.repeat(65) + '0' + ']'.repeat(65), 'JSON nesting too deep'],
  ])
    assert.deepEqual(parseStrictJson(raw, 512), { ok: false, error: reason }, raw);
});
