// qqz P2-4: a schema-valid area id of "__proto__" (allowed by ID_RE) must
// not break projection. The areas tree is keyed by attacker-controlled ids;
// a plain {} map invokes the Object.prototype setter and drops the subtree.
import assert from 'node:assert/strict';
import test from 'node:test';
import { projectSnapshot } from '../../src/schema3/validate-core.mjs';

test('qqz P2-4: __proto__ area id projects without prototype pollution', () => {
  const manifest = { issued: '2030-01-01T00:00:00Z', sources: [], coverage: [] };
  const bundle = {
    areas: [
      { id: '__proto__', level: 'world' },
      { id: 'CA', parentId: '__proto__', level: 'country' },
    ],
    reports: [],
    assessments: [],
    decisions: [],
    links: [],
  };
  const res = projectSnapshot(manifest, bundle, '2030-01-01T12:00:00Z', 'CA');
  assert.equal(res.ok, true);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
  assert.equal('CA' in {}, false);
});
