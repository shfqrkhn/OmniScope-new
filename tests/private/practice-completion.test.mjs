// GC-SLE checklist 5.2 + 5.5 (OmniScope-new): completion summary must never
// exceed the current lesson pool denominator when imported lessons replace
// bundled lessons; practice inputs carry lang="fr" + spellcheck disabled and
// Private's zero-external-link audit is preserved with plain-text citations.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { auditPrivateDocumentHtml } from '../../src/privacy/isolation-policy.mjs';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import { practiceCompletionInPool } from '../../src/private/practice.mjs';

test('practiceCompletionInPool bounds done by current pool and keeps bundled counts exact', () => {
  const rec = (id) => ({ lessonId: id, last: '2030-01-01T10:00:00Z', rating: 'ready' });
  assert.deepEqual(practiceCompletionInPool([rec('fr_01'), rec('fr_02'), rec('fr_03')], BUNDLED_LESSONS), {
    done: 3,
    total: 12,
    totalRecords: 3,
  });
  // Imported pool with 3 disjoint lesson ids after completing 5 bundled lessons.
  const importedPool = [{ id: 'imp_1' }, { id: 'imp_2' }, { id: 'imp_3' }];
  const prev = [rec('fr_01'), rec('fr_02'), rec('fr_03'), rec('fr_04'), rec('fr_05')];
  const comp = practiceCompletionInPool(prev, importedPool);
  assert.equal(comp.done, 0);
  assert.equal(comp.total, 3);
  assert.equal(comp.totalRecords, 5);
  // Partial overlap: 2 of 3 current-pool ids completed.
  const mixed = [rec('fr_01'), rec('imp_2'), rec('imp_3'), rec('imp_3')];
  assert.deepEqual(practiceCompletionInPool(mixed, importedPool), { done: 2, total: 3, totalRecords: 4 });
  // Degenerate inputs never throw and never yield done > total.
  for (const [p, l] of [
    [null, null],
    [undefined, []],
    [prev, []],
    [{ lessonId: 42 }, [null, { id: 'x' }]],
  ]) {
    const r = practiceCompletionInPool(p, l);
    assert.ok(r.done >= 0 && r.done <= r.total, JSON.stringify(r));
  }
});

test('Private practice markup tags French draft lang="fr" with spellcheck off and keeps zero-anchor citation card clean', () => {
  const html = readFileSync(new URL('../../src/private/index.html', import.meta.url), 'utf8');
  const draftTag = (html.match(/<textarea[^>]*id="draft-input"[^>]*>/) || [''])[0];
  assert.match(draftTag, /lang="fr"/, draftTag);
  assert.match(draftTag, /spellcheck="false"/);
  assert.match(draftTag, /autocorrect="off"/);
  assert.match(draftTag, /autocapitalize="off"/);
  assert.match(draftTag, /autocomplete="off"/);
  const audit = auditPrivateDocumentHtml(html);
  assert.equal(audit.ok, true, JSON.stringify(audit.violations));
  const cite = (html.match(/<div class="card" id="french-ref-citations">[\s\S]*?<\/div>/) || [''])[0];
  assert.ok(cite, 'reference citation card present');
  for (const label of ['Public Service Commission', 'TV5MONDE', 'Mauril', 'BonjourBureaucrat', 'RFI']) {
    assert.ok(cite.includes(label), `citation card mentions ${label}`);
  }
  assert.doesNotMatch(cite, /<a\b/i, 'Private audit forbids anchors; citations are plain text only');
  assert.doesNotMatch(cite, /href\s*=/i);
});
