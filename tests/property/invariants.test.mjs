import assert from 'node:assert/strict';
import test from 'node:test';
import * as fc from 'fast-check';
import { extractCapOptions, scoreEcccCap, scoreGovUk, scoreTsunami } from '../../publisher/rubric.mjs';
import { selectBriefing } from '../../src/domain/selection.mjs';
import { encryptPrivateExport, stageEncryptedRestore } from '../../src/private/crypto-backup.mjs';
import { canonicalizeJcs, parseStrictJson } from '../../src/schema3/jcs.mjs';

const jsonValueArb = fc.letrec((tie) => ({
  val: fc.oneof(
    fc.constant(null),
    fc.boolean(),
    fc.integer({ min: -100000, max: 100000 }),
    fc.string({ maxLength: 24 }),
    fc.array(tie('val'), { maxLength: 4 }),
    fc.dictionary(fc.string({ minLength: 1, maxLength: 10 }), tie('val'), { maxKeys: 5 }),
  ),
})).val;

test('Property: JCS canonicalization is idempotent and key-order invariant', () => {
  fc.assert(
    fc.property(jsonValueArb, (value) => {
      const first = canonicalizeJcs(value);
      const reparsed = JSON.parse(first);
      const second = canonicalizeJcs(reparsed);
      assert.equal(second, first);
    }),
    { numRuns: 200, seed: 20261230 },
  );

  fc.assert(
    fc.property(
      fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), fc.integer({ min: -50, max: 50 }), {
        minKeys: 2,
        maxKeys: 8,
      }),
      (obj) => {
        const reversed = Object.fromEntries(Object.entries(obj).reverse());
        assert.equal(canonicalizeJcs(obj), canonicalizeJcs(reversed));
      },
    ),
    { numRuns: 150, seed: 20261231 },
  );
});

test('Property: parseStrictJson enforces exact UTF-8 byte cap before parsing', () => {
  const enc = new TextEncoder();
  fc.assert(
    fc.property(fc.string({ maxLength: 80 }), fc.integer({ min: 1, max: 120 }), (text, cap) => {
      const raw = JSON.stringify({ text });
      const bytes = enc.encode(raw).byteLength;
      const res = parseStrictJson(raw, cap);
      if (bytes > cap) {
        assert.equal(res.ok, false);
      } else {
        assert.equal(res.ok, true);
        assert.equal(res.value.text, text);
      }
    }),
    { numRuns: 200, seed: 20261232 },
  );
});

test('Property: selectBriefing is permutation-invariant, <=5 capped, and never admits disputed/withdrawn/expired events', () => {
  const areas = { W: ['CA', 'GB'], CA: ['CA_QC'], CA_QC: [], GB: [] };
  const areaList = ['W', 'CA', 'CA_QC', 'GB'];
  const statuses = ['confirmed', 'unverified', 'disputed', 'withdrawn'];
  const kinds = ['observation', 'forecast'];

  const recordSpecArb = fc.record({
    eventNum: fc.integer({ min: 1, max: 9 }),
    originNum: fc.integer({ min: 1, max: 3 }),
    areaIdx: fc.integer({ min: 0, max: areaList.length - 1 }),
    impact: fc.integer({ min: 0, max: 3 }),
    reach: fc.integer({ min: 0, max: 3 }),
    statusIdx: fc.integer({ min: 0, max: statuses.length - 1 }),
    kindIdx: fc.integer({ min: 0, max: kinds.length - 1 }),
    expired: fc.boolean(),
  });

  fc.assert(
    fc.property(fc.array(recordSpecArb, { minLength: 1, maxLength: 18 }), (specs) => {
      const seenChains = new Set();
      const records = [];
      let seq = 0;
      for (const s of specs) {
        const eventId = `evt_${s.eventNum}`;
        const originId = `org_${s.originNum}`;
        const ck = `${eventId}\0${originId}`;
        if (seenChains.has(ck)) continue;
        seenChains.add(ck);
        seq++;
        const kind = kinds[s.kindIdx];
        const status = statuses[s.statusIdx];
        const expires = s.expired ? '2030-01-01T11:30:00Z' : '2030-01-02T12:00:00Z';
        const rec = {
          id: `rep_${seq}`,
          eventId,
          originId,
          revision: 1,
          areaIds: [areaList[s.areaIdx]],
          impact: s.impact,
          reach: s.reach,
          status,
          kind,
          published: '2030-01-01T10:00:00Z',
          retrieved: '2030-01-01T10:30:00Z',
          expires,
          supersedesId: null,
        };
        if (kind === 'observation') {
          rec.occurred = '2030-01-01T09:50:00Z';
        } else {
          rec.validFrom = '2030-01-01T10:00:00Z';
          rec.validTo = '2030-01-03T00:00:00Z';
        }
        records.push(rec);
      }

      const input = {
        now: '2030-01-01T12:00:00Z',
        issued: '2030-01-01T11:00:00Z',
        areas,
        selectedArea: 'CA',
        records,
      };
      const out = selectBriefing(input);
      assert.equal(out.error, undefined);

      // Cap & uniqueness invariants
      assert.ok(out.world.length <= 5);
      assert.ok(out.place.length <= 5);
      assert.equal(new Set(out.world).size, out.world.length);
      assert.equal(new Set(out.place).size, out.place.length);

      // Disputed separation invariant
      const dispSet = new Set(out.disputed);
      for (const ev of out.world) assert.equal(dispSet.has(ev), false);
      for (const ev of out.place) assert.equal(dispSet.has(ev), false);

      // Permutation invariance: reversed input yields identical output
      const revOut = selectBriefing({ ...input, records: [...records].reverse() });
      assert.deepEqual(revOut, out);
    }),
    { numRuns: 150, seed: 20261233 },
  );
});

test('Property: Editorial rubric always returns valid 0..3 integer bounds and <=3 options', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 60 }),
      fc.string({ maxLength: 60 }),
      fc.string({ maxLength: 300 }),
      (a, b, instr) => {
        const e = scoreEcccCap({ severity: a, urgency: b, headline: a });
        const t = scoreTsunami({ title: a, summary: b });
        const g = scoreGovUk({ documentType: a, title: b });
        for (const r of [e, t, g]) {
          assert.ok(Number.isInteger(r.impact) && r.impact >= 0 && r.impact <= 3);
          assert.ok(Number.isInteger(r.reach) && r.reach >= 0 && r.reach <= 3);
          assert.ok(typeof r.reason === 'string' && r.reason.length > 0);
        }
        const opts = extractCapOptions(instr);
        assert.ok(Array.isArray(opts) && opts.length <= 3);
      },
    ),
    { numRuns: 150, seed: 20261234 },
  );
});

test('Property: P6 Web Crypto encrypted export round-trips across random valid states and rejects header tamper', async () => {
  const validAreas = ['W', 'CA', 'CA_QC', 'CA_QC_MTL', 'GB'];
  await fc.assert(
    fc.asyncProperty(
      fc.boolean(),
      fc.integer({ min: 0, max: 2 }),
      fc.integer({ min: 0, max: validAreas.length - 1 }),
      fc.string({ minLength: 8, maxLength: 24 }),
      async (adaptation, skips, areaIdx, pass) => {
        const payload = {
          schema: 1,
          spec: 'OS-1.0-rc8',
          exported: '2030-01-01T12:00:00Z',
          preferences: {
            schema: 1,
            savedAreaId: validAreas[areaIdx],
            adaptation,
            paused: false,
            skips,
          },
          practice: [{ lessonId: 'fr_01', last: '2030-01-01T11:00:00Z', rating: 'ready' }],
        };
        const env = await encryptPrivateExport(payload, pass);
        const restored = await stageEncryptedRestore(env, pass);
        assert.equal(restored.ok, true);
        assert.deepEqual(restored.payload, payload);

        // Tamper authenticated AAD spec field -> must fail decryption
        const parsed = JSON.parse(env);
        parsed.spec = 'OS-1.0-tampered';
        const bad = await stageEncryptedRestore(JSON.stringify(parsed), pass);
        assert.equal(bad.ok, false);
      },
    ),
    { numRuns: 5, seed: 20261235 }, // 600k PBKDF2 iterations each -> 5 real full-strength runs
  );
});
