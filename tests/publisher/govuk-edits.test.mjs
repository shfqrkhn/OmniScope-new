import assert from 'node:assert/strict';
import test from 'node:test';
import * as gov from '../../publisher/adapters/govuk.mjs';
import { selectBriefing } from '../../src/domain/selection.mjs';

const time = (h) => '2030-01-01T' + String(h).padStart(2, '0') + ':00:00Z';
const opts = { retrieved: time(15), expires: time(23) };
const oldClaim = 'Ten synthetic places are available.';
const newClaim = 'Twenty synthetic places are available.';
const original = {
  content_id: 'pilot',
  base_path: '/government/news/pilot',
  title: 'Fixture',
  first_published_at: time(8),
  public_updated_at: time(8),
  details: { body: '<p>' + oldClaim + '</p>' },
};
const admin = {
  ...original,
  public_updated_at: time(11),
  details: { body: original.details.body + '<p>FAQ index</p>' },
};
const change = { ...admin, public_updated_at: time(12), details: { body: '<p>' + newClaim + '</p>' } };
const notice = { ...change, withdrawn_notice: { withdrawn_at: time(14), explanation: 'Fixture withdrawn.' } };
const first = gov.normalizeGovUkContent(original, { ...opts, retrieved: time(8) }).report;
const peer = gov.normalizeGovUkContent(
  { ...original, content_id: 'peer', base_path: '/government/news/peer', first_published_at: time(10) },
  opts,
).report;
const compare = (after, review, before = original, previous = first) =>
  gov.compareGovUkEdit(before, after, previous, { ...opts, review });
function order(reports) {
  const records = [...reports, peer].map((r) => ({
    ...r,
    status: r.issuerState === 'withdrawn' ? 'withdrawn' : 'confirmed',
    supersedesId: r.supersedesId ?? null,
  }));
  const result = selectBriefing({
    records,
    areas: { W: ['GB'], GB: [] },
    selectedArea: 'GB',
    issued: time(15),
    now: time(15),
  });
  assert.equal(result.error, undefined);
  return result.world;
}
test('C3 administrative body additions preserve old bytes and actual rank', () => {
  const result = compare(admin, { before: oldClaim, after: oldClaim });
  assert.equal(result.state, 'unchanged');
  assert.deepEqual(result.report, first);
  assert.deepEqual(order([result.report]), [peer.eventId, first.eventId]);
  assert.equal(compare({ ...original, public_updated_at: time(13) }).state, 'unchanged');
});
test('C3 reviewed replacement moves rank once, subsequent FAQ keeps revised time', () => {
  const result = compare(change, { before: oldClaim, after: newClaim });
  assert.equal(result.state, 'revised');
  assert.equal(result.report.published, time(12));
  assert.equal(result.report.supersedesId, first.id);
  assert.equal(result.report.summary, newClaim);
  assert.deepEqual(order([first, result.report]), [first.eventId, peer.eventId]);
  const later = { ...change, public_updated_at: time(13), details: { body: change.details.body + '<p>FAQ</p>' } };
  assert.deepEqual(compare(later, { before: newClaim, after: newClaim }, change, result.report).report, result.report);
});
test('C3 absent page, identity drift and unsubstantiated changes supply no revision', () => {
  for (const after of [
    null,
    { ...change, content_id: 'other' },
    { ...change, base_path: '/other' },
    { ...change, public_updated_at: time(16) },
    { ...change, public_updated_at: time(7) },
    { ...change, withdrawn_notice: {} },
    { ...change, details: { body: change.details.body + original.details.body } },
  ]) {
    const result = compare(after, { before: oldClaim, after: newClaim });
    assert.equal(result.state, 'hold');
    assert.equal(result.report, undefined);
  }
  assert.equal(compare(change).state, 'hold');
  assert.equal(compare(change, { before: 'invented', after: newClaim }).state, 'hold');
  assert.equal(compare(admin, { before: oldClaim, after: newClaim }).state, 'hold');
});
test('C3 explicit notice withdraws, disappearance never implies withdrawal', () => {
  assert.notEqual(gov.normalizeGovUkContent(notice, opts).report?.issuerState, 'active');
  const result = compare(notice);
  assert.equal(result.state, 'withdrawn');
  assert.equal(result.report.issuerState, 'withdrawn');
  assert.equal(result.report.published, time(14));
  assert.deepEqual(order([first, result.report]), [peer.eventId]);
  assert.equal(compare(null).state, 'hold');
  assert.equal(compare({ ...notice, withdrawn_notice: { withdrawn_at: time(17) } }).state, 'hold');
});
test('C3 reject hidden text, stale baselines and mismatched predecessors', () => {
  const review = { before: oldClaim, after: newClaim };
  for (const body of [
    '<!--' + change.details.body + '-->',
    '<script>' + change.details.body + '</script>',
    change.details.body + change.details.body,
  ]) {
    assert.equal(compare({ ...change, details: { body } }, review).state, 'hold');
  }
  assert.equal(compare(change, review, original, { ...first, id: 'wrong_report' }).state, 'hold');
  assert.equal(compare(change, review, { ...original, public_updated_at: time(16) }).state, 'hold');
  assert.equal(compare({ ...change, public_updated_at: time(11) }, review, admin).state, 'hold');
  assert.equal(compare({ ...change, withdrawn_notice: { withdrawn_at: '2030-02-30T10:00:00Z' } }).state, 'hold');
});
