import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { auditPrivateDocumentHtml } from '../../src/privacy/isolation-policy.mjs';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import { PRACTICE_EN_STRINGS, SLE_EN_STRINGS, SLE_FR_STRINGS } from '../../src/private/practice-strings.mjs';
import {
  SLE_TRACK_ITEM_REGISTER,
  SLE_TRACK_ITEMS,
  SLE_TRACK_PROVENANCE,
  SLE_TRACK_STRANDS,
  sleInstructionFor,
  sleTrackKindLabel,
} from '../../src/private/sle-practice.mjs';
import { parseProvenanceCsv } from '../../tools/verify-release-hygiene.mjs';

const urlOf = (rel) => new URL(rel, import.meta.url);

test('3.7 SLE per-item provenance register & H9/file provenance: 1:1 IDs, exact honest reviewStatus, MIT licence matching PROVENANCE.csv', () => {
  assert.equal(SLE_TRACK_PROVENANCE.reviewStatus, 'author-reviewed (independent linguistic review NOT_RUN)');
  assert.equal(SLE_TRACK_PROVENANCE.licenceSpdx, 'MIT');
  assert.ok(SLE_TRACK_PROVENANCE.author.length > 5);
  assert.equal(SLE_TRACK_ITEM_REGISTER.length, SLE_TRACK_ITEMS.length);
  assert.equal(SLE_TRACK_ITEMS.length, 18, 'SLE track bank count unchanged');
  for (let i = 0; i < SLE_TRACK_ITEMS.length; i++) {
    const item = SLE_TRACK_ITEMS[i];
    const entry = SLE_TRACK_ITEM_REGISTER[i];
    assert.equal(entry.id, item.id, 'register preserves bank order and 1:1 id');
    assert.equal(entry.strand, item.strand);
    assert.equal(entry.level, item.level);
    assert.equal(entry.kind, item.kind);
    assert.equal(entry.author, SLE_TRACK_PROVENANCE.author);
    assert.equal(entry.licenceSpdx, 'MIT');
    assert.equal(entry.reviewStatus, 'author-reviewed (independent linguistic review NOT_RUN)');
    assert.doesNotMatch(entry.reviewStatus, /^reviewed$/i);
    assert.ok(typeof entry.competency === 'string' && entry.competency.length > 10);
    assert.ok(Object.isFrozen(entry));
  }
  assert.ok(Object.isFrozen(SLE_TRACK_ITEM_REGISTER));

  // H9 lessons keep non-empty credit and PROVENANCE.csv pins sha256 of shipped source files:
  for (const l of BUNDLED_LESSONS) {
    assert.ok(typeof l.credit === 'string' && l.credit.length > 0);
  }
  const csvText = readFileSync(urlOf('../../assets/PROVENANCE.csv'), 'utf8');
  const parsed = parseProvenanceCsv(csvText);
  assert.equal(parsed.ok, true, parsed.error || 'PROVENANCE.csv parses');
  for (const rel of ['src/private/sle-practice.mjs', 'src/private/lessons.mjs', 'src/private/practice-strings.mjs']) {
    const recorded = parsed.rows.get(rel);
    assert.ok(recorded, `PROVENANCE.csv covers ${rel}`);
    const expectedSha = createHash('sha256')
      .update(readFileSync(urlOf('../../' + rel)))
      .digest('hex');
    assert.equal(recorded, expectedSha, `PROVENANCE.csv sha256 current for ${rel}`);
  }
});

test('5.6 practice-strings.mjs externalizes French-practice and SLE English chrome separated from lang="fr" French content', () => {
  assert.ok(Object.isFrozen(PRACTICE_EN_STRINGS) && Object.isFrozen(SLE_EN_STRINGS) && Object.isFrozen(SLE_FR_STRINGS));
  assert.equal(SLE_FR_STRINGS.aucunDesChoixOfferts, 'Aucun des choix offerts');
  assert.equal(PRACTICE_EN_STRINGS.settings.resetLearnedButton, 'Reset learned preferences only');
  assert.equal(PRACTICE_EN_STRINGS.offerPause.skipOfferButton, 'Skip French offer');
  assert.equal(PRACTICE_EN_STRINGS.settings.absenceRestartButton, 'Start fresh session (zero debt)');
  assert.ok(
    typeof PRACTICE_EN_STRINGS.offerPause.consentLabel === 'string' &&
      PRACTICE_EN_STRINGS.offerPause.consentLabel.length > 10,
  );

  // Live functions in sle-practice.mjs and controller in app.mjs actually consume the strings module:
  const sSource = readFileSync(urlOf('../../src/private/sle-practice.mjs'), 'utf8');
  const aSource = readFileSync(urlOf('../../src/private/app.mjs'), 'utf8');
  assert.match(sSource, /from '\.\/practice-strings\.mjs'/);
  assert.match(aSource, /from '\/lib\/practice-strings\.mjs'/);
  assert.ok(
    !sSource.includes(
      "'Speak your answer aloud privately — no microphone or recording is used. Then reveal an example answer and self-check against the criteria.'",
    ),
    'oral instruction externalized out of sle-practice.mjs',
  );
  assert.ok(
    !aSource.includes("'Skill area changed — progress is session-only and non-official.'"),
    'SLE strand status externalized out of app.mjs',
  );
  assert.ok(
    !aSource.includes("'Model answer shown — non-official practice feedback.'"),
    'SLE reveal status externalized out of app.mjs',
  );
  assert.ok(
    !aSource.includes(
      "'Session ended — no draft was saved. Press Resume to continue from this point, or choose a filter above.'",
    ),
    'SLE ended instruction externalized out of app.mjs',
  );

  // Identical runtime values preserved (no behaviour drift from refactor):
  assert.deepEqual(
    SLE_TRACK_STRANDS.map((s) => ({ id: s.id, label: s.label })),
    SLE_EN_STRINGS.strandLabels.map((s) => ({ id: s.id, label: s.label })),
  );
  const oralItem = SLE_TRACK_ITEMS.find((x) => x.strand === 'oral');
  assert.equal(sleInstructionFor(oralItem), SLE_EN_STRINGS.instructions.oral);
  const errItem = SLE_TRACK_ITEMS.find((x) => x.kind === 'erreur');
  assert.ok(sleInstructionFor(errItem).includes(SLE_FR_STRINGS.aucunDesChoixOfferts));
  assert.equal(sleTrackKindLabel(errItem), 'Error identification (writing)');
  assert.equal(PRACTICE_EN_STRINGS.modelAnswerPrefix, 'Model answer: ');

  // MPES discloses partial scope honestly (practice/SLE externalized, rest still inline, not full externalization):
  const mpes = readFileSync(urlOf('../../docs/MPES.md'), 'utf8');
  assert.match(mpes, /practice-strings\.mjs/);
  assert.match(mpes, /remain inline|still inline/);
  assert.doesNotMatch(mpes, /Interface strings are currently inline \(not externalized\)/);
});

test('4.1 Private citations source-honest and non-interactive; roadmap disposition honest about link-out NOT_RUN in alpha', () => {
  const privHtml = readFileSync(urlOf('../../src/private/index.html'), 'utf8');
  const pubHtml = readFileSync(urlOf('../../src/public/index.html'), 'utf8');
  const audit = auditPrivateDocumentHtml(privHtml);
  assert.equal(audit.ok, true, JSON.stringify(audit.violations));
  assert.equal(auditPrivateDocumentHtml(privHtml).violations.includes('anchor_tag'), false);

  const cite = (privHtml.match(/<div class="card" id="french-ref-citations">[\s\S]*?<\/div>/) || [''])[0];
  for (const s of [
    'Public Service Commission',
    'TV5MONDE',
    'Mauril',
    'BonjourBureaucrat',
    'RFI',
    'NOT_RUN',
    '4d2c9971',
    'link-out UI NOT_RUN',
  ]) {
    assert.ok(cite.includes(s), `Private citation card includes ${s}`);
  }
  assert.ok(
    cite.includes('TV5MONDE — <span lang="fr">Apprendre le français</span>'),
    'existing TV5MONDE lang=fr span pin preserved',
  );
  assert.doesNotMatch(cite, /<a\b|href\s*=/i);

  // Public also uses non-interactive citations in alpha:
  assert.match(pubHtml, /Citations are non-interactive text in alpha/);
  assert.doesNotMatch(pubHtml, /<a[^>]+href="https?:/i, 'Public static HTML has no external http(s) anchors');

  const roadmap = readFileSync(urlOf('../../docs/operations/feature-parity-roadmap.md'), 'utf8');
  const movedLine = roadmap.split('\n').find((l) => l.startsWith('| Moved apps (')) || '';
  assert.ok(
    movedLine.includes('4d2c9971') && movedLine.includes('link-out UI NOT_RUN'),
    'roadmap moved-apps row discloses source-verified Bonjour and link-out NOT_RUN',
  );
});

test('4.3 roadmap DrillDingo and ProjectPopQuiz claims match actual code (H9 reveal vs SLE MCQ vs exam-quiz panel)', () => {
  const roadmap = readFileSync(urlOf('../../docs/operations/feature-parity-roadmap.md'), 'utf8');
  const lines = roadmap.split('\n');
  const drillLine = lines.find((l) => l.startsWith('| DrillDingo |')) || '';
  const quizLine = lines.find((l) => l.startsWith('| ProjectPopQuiz |')) || '';
  assert.ok(drillLine, 'DrillDingo row present');
  assert.ok(quizLine, 'ProjectPopQuiz row present');

  // Honesty annotations present:
  assert.ok(
    drillLine.includes('NOT_RUN') && /partial|Partial|pattern-only|scope note/i.test(drillLine),
    'DrillDingo row scoped honestly with NOT_RUN',
  );
  assert.ok(
    !drillLine.includes('| Is OmniScope private practice (R06) |'),
    'unqualified DrillDingo = R06 absorption claim removed from notes',
  );
  assert.ok(
    quizLine.includes('exam-quiz.mjs') && quizLine.includes('NOT_RUN'),
    'ProjectPopQuiz row points to actual quiz module and discloses parity NOT_RUN',
  );
  assert.ok(
    /SLE/.test(quizLine) && /H9/.test(quizLine),
    'ProjectPopQuiz note distinguishes SLE MCQ from H9 reveal flow',
  );

  // Code reality check that the doc claims match:
  const appSrc = readFileSync(urlOf('../../src/private/app.mjs'), 'utf8');
  assert.match(appSrc, /from '\/domain\/exam-quiz\.mjs'/);
  const finishBody = (appSrc.match(/function finishLesson\(rating\) \{([\s\S]*?)\n\}/) || ['', ''])[1];
  assert.ok(finishBody.includes('recordPracticeAction'), 'H9 finishLesson uses self-rated recordPracticeAction');
  assert.ok(
    !finishBody.includes('gradeQuiz') && !finishBody.includes('prepareQuiz'),
    'H9 finishLesson does NOT use exam-quiz MCQ engine',
  );
  assert.equal(BUNDLED_LESSONS.length, 12, 'H9 frozen twelve-lesson set untouched');
  assert.ok(
    SLE_TRACK_ITEMS.filter((x) => Array.isArray(x.options) && x.options.length === 4).length >= 10,
    'SLE track has original MCQ items',
  );
});
