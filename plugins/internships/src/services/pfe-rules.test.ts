import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_INTERNSHIP_SETTINGS,
  mergeInternshipSettings,
  pickInternshipMailTemplate,
  renderInternshipMail,
  resolveInternshipSettings,
} from '@eduscola/contracts';
import {
  addMonths,
  canMoveDefense,
  canMoveSupervisionRequest,
  canReviewDocument,
  checkPeriod,
  aggregateGrades,
  canMovePv,
  computePfePhase,
  documentReviewState,
  effectiveDuration,
  effectiveQuota,
  finalReportAllowed,
  letterAction,
  midTermGate,
  pvFinalGrade,
  pvLockBlocker,
  pvMissingRoles,
  pvRowEditable,
  pvRowGrade,
  pvRowVisible,
  quotaAllows,
  scoresFromGrade,
} from './pfe-rules';

test('period: calendar months, both ends inclusive', () => {
  const b = { min: 4, max: 6 };
  assert.equal(checkPeriod('2026-02-01', '2026-05-31', b), null, 'exactly 4 months');
  assert.equal(checkPeriod('2026-02-01', '2026-05-30', b), 'period_too_short');
  assert.equal(checkPeriod('2026-02-01', '2026-07-31', b), null, 'exactly 6 months');
  assert.equal(checkPeriod('2026-02-01', '2026-08-01', b), 'period_too_long');
  assert.equal(checkPeriod('2026-03-10', '2026-03-01', b), 'period_order');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28', 'end-of-month clamps');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29', 'leap year');
  assert.equal(addMonths('2026-11-15', 3), '2027-02-15', 'year rollover');
});

test('period: the type bounds win, each side falls back alone', () => {
  assert.deepEqual(effectiveDuration({ minMonths: null, maxMonths: null }, { min: 4, max: 6 }), { min: 4, max: 6 });
  assert.deepEqual(effectiveDuration({ minMonths: 2, maxMonths: null }, { min: 4, max: 6 }), { min: 2, max: 6 });
  assert.deepEqual(effectiveDuration({ minMonths: null, maxMonths: 12 }, { min: 4, max: 6 }), { min: 4, max: 12 });
});

test('quota: override beats default, the last seat is the quota itself', () => {
  assert.equal(effectiveQuota(null, 8), 8);
  assert.equal(effectiveQuota(3, 8), 3);
  assert.equal(effectiveQuota(0, 8), 0, 'an explicit 0 means this teacher takes nobody');
  assert.equal(quotaAllows(2, 3), true);
  assert.equal(quotaAllows(3, 3), false);
  assert.equal(quotaAllows(0, 0), false);
});

test('mid-term defense: progress AT the threshold is enough, plus company authorization', () => {
  assert.deepEqual(midTermGate(61, 60, true), []);
  // Feedback #650 (2026-11-24): the threshold is a MINIMUM again — reaching it opens the defense.
  assert.deepEqual(midTermGate(60, 60, true), [], 'exactly the threshold opens it (minimum)');
  assert.deepEqual(midTermGate(60.01, 60, true), [], 'just above opens it');
  assert.deepEqual(midTermGate(59.99, 60, true), ['progress_below_threshold'], 'just under stays closed');
  assert.deepEqual(midTermGate(90, 60, false), ['company_authorization']);
  assert.deepEqual(midTermGate(90, 60, false, false), [], 'a school may waive the authorization');
  assert.deepEqual(midTermGate(null, 60, true), ['progress_below_threshold'], 'no progress measured = closed');
  assert.deepEqual(midTermGate(10, 60, false), ['progress_below_threshold', 'company_authorization']);
});

test('final report: blocked until the company authorizes (when required)', () => {
  assert.equal(finalReportAllowed(false), false);
  assert.equal(finalReportAllowed(true), true);
  assert.equal(finalReportAllowed(false, false), true);
});

test('letter: issued once everything is validated, regenerated after a replacement', () => {
  const base = { enabled: true, status: 'submitted', requiredCount: 3, allValidated: true, hasLetter: false, needsRegeneration: false };
  assert.equal(letterAction(base), 'issue');
  assert.equal(letterAction({ ...base, allValidated: false }), 'none', 'a document still pending');
  assert.equal(letterAction({ ...base, hasLetter: true }), 'none', 'already issued, nothing changed');
  assert.equal(letterAction({ ...base, hasLetter: true, needsRegeneration: true }), 'regenerate');
  assert.equal(letterAction({ ...base, hasLetter: true, needsRegeneration: true, allValidated: false }), 'none', 'wait for the new version to be validated');
  assert.equal(letterAction({ ...base, status: 'draft' }), 'none', 'a draft gets no letter');
  assert.equal(letterAction({ ...base, enabled: false }), 'none', 'turned off by the school');
  assert.equal(letterAction({ ...base, requiredCount: 0 }), 'none', 'nothing required = nothing to attest');
});

test('documents: the current version decides the kind', () => {
  const s = documentReviewState(['demande', 'convention', 'cahier-charges', 'attestation-assurance'], [
    { kind: 'demande', reviewStatus: 'validated' },
    { kind: 'convention', reviewStatus: 'pending' },
    { kind: 'cahier-charges', reviewStatus: 'rejected' },
  ]);
  assert.deepEqual(s.validated, ['demande']);
  assert.deepEqual(s.pending, ['convention']);
  assert.deepEqual(s.rejected, ['cahier-charges']);
  assert.deepEqual(s.missing, ['attestation-assurance']);
  assert.equal(s.allValidated, false);
  assert.equal(documentReviewState([], []).allValidated, false, 'nothing required = no letter to issue');
});

test('sub-workflow graphs', () => {
  assert.equal(canReviewDocument('pending', 'validated'), true);
  assert.equal(canReviewDocument('validated', 'rejected'), false, 'a validated document is final');
  assert.equal(canMoveSupervisionRequest('pending', 'validated'), true);
  assert.equal(canMoveSupervisionRequest('rejected', 'validated'), false);
  assert.equal(canMoveDefense('requested', 'accepted'), true);
  assert.equal(canMoveDefense('held', 'cancelled'), false);
  assert.equal(canMoveSupervisionRequest('validated', 'replaced'), true, 'a change of supervisor replaces the validated one');
  assert.equal(canMoveSupervisionRequest('validated', 'withdrawn'), false);
  assert.equal(canMovePv('open', 'locked'), true);
  assert.equal(canMovePv('locked', 'open'), true, 'reopening is a transition (audited by the plugin)');
  assert.equal(canMovePv('open', 'open'), false);
});

test('PV: own row only, frozen once submitted, nothing after lock', () => {
  const rows = [
    { teacherId: 't1', role: 'president' as const, grade: 15, submitted: true },
    { teacherId: 't2', role: 'rapporteur' as const, grade: null, submitted: false },
  ];
  assert.equal(pvRowEditable('open', rows, 't2'), true);
  assert.equal(pvRowEditable('open', rows, 't1'), false, 'a submitted line is frozen');
  assert.equal(pvRowEditable('open', rows, 't9'), false, 'not on the jury');
  assert.equal(pvRowEditable('open', rows, null), false);
  assert.equal(pvRowEditable('locked', rows, 't2'), false, 'locked is final');
  assert.match(pvLockBlocker('open', rows, ['president', 'rapporteur'], 2) ?? '', /every jury member/);
  assert.equal(pvFinalGrade(rows, 'mean'), null);
  const draft = [rows[0], { ...rows[1], grade: 12.5, submitted: false }];
  assert.equal(pvFinalGrade(draft, 'mean'), null, 'a draft grade is not a submission');
  const graded = [rows[0], { ...rows[1], grade: 12.5, submitted: true }];
  assert.equal(pvLockBlocker('open', graded, ['president', 'rapporteur'], 2), null);
  assert.match(pvLockBlocker('open', graded, ['president', 'rapporteur'], 3) ?? '', /at least 3 members/, 'the configured minimum');
  assert.equal(pvFinalGrade(graded, 'mean'), 13.75);
  assert.equal(pvFinalGrade([...graded, { teacherId: 't3', role: 'member', grade: 18, submitted: true }], 'median'), 15);
  assert.deepEqual(pvMissingRoles([rows[0]], ['president', 'rapporteur']), ['rapporteur']);
  assert.match(pvLockBlocker('locked', graded, []) ?? '', /already locked/);
  assert.equal(aggregateGrades([], 'mean'), null);
});

test('PV grid: weighted criteria on 20, technical grade on its own', () => {
  const grid = [
    { code: 'technical', label: 'Technique', max: 20, weight: 2, technical: true },
    { code: 'oral', label: 'Oral', max: 10, weight: 1, technical: false },
  ];
  assert.deepEqual(pvRowGrade(grid, { technical: 16, oral: 7 }), { grade: 15.33, technicalGrade: 16 });
  assert.throws(() => pvRowGrade(grid, { technical: 16 }), /score is required for: oral/);
  assert.throws(() => pvRowGrade(grid, { technical: 21, oral: 5 }), /between 0 and 20/);
  assert.throws(() => pvRowGrade(grid, { technical: 10, oral: 5, extra: 1 }), /unknown grid criterion/);
  const single = [DEFAULT_INTERNSHIP_SETTINGS.pv.grid[0]];
  assert.deepEqual(scoresFromGrade(single, 14), { technical: 14 });
  assert.throws(() => scoresFromGrade(grid, 14), /several criteria/);
});

test('PV visibility: other members hidden until you submit, student until the lock', () => {
  const rows = [
    { teacherId: 't1', role: 'president' as const, grade: 15, submitted: true },
    { teacherId: 't2', role: 'rapporteur' as const, grade: 12, submitted: false },
  ];
  assert.equal(pvRowVisible({ kind: 'jury', teacherId: 't2' }, 'open', rows[0], rows), false, 't2 has not submitted yet');
  assert.equal(pvRowVisible({ kind: 'jury', teacherId: 't2' }, 'open', rows[1], rows), true, 'own line');
  assert.equal(pvRowVisible({ kind: 'jury', teacherId: 't1' }, 'open', rows[1], rows), true, 't1 submitted');
  assert.equal(pvRowVisible({ kind: 'staff' }, 'open', rows[1], rows), true);
  assert.equal(pvRowVisible({ kind: 'other' }, 'open', rows[0], rows), false);
  assert.equal(pvRowVisible({ kind: 'other' }, 'locked', rows[0], rows), true);
});

test('phase', () => {
  const base = { status: 'submitted', documentsAllValidated: true, letterIssued: true, letterEnabled: true, supervisorAssigned: false };
  assert.equal(computePfePhase({ ...base, documentsAllValidated: false }), 1);
  assert.equal(computePfePhase({ ...base, letterIssued: false }), 1);
  assert.equal(computePfePhase(base), 2);
  assert.equal(computePfePhase({ ...base, status: 'ready' }), 3);
  assert.equal(computePfePhase({ ...base, status: 'in-progress' }), 4);
  assert.equal(computePfePhase({ ...base, status: 'completed' }), 5);
});

test('settings: platform defaults (brief) and tenant override', () => {
  const d = DEFAULT_INTERNSHIP_SETTINGS;
  assert.deepEqual(d.durationMonths, { min: 4, max: 6 });
  assert.equal(d.defaultTeacherQuota, 6);
  assert.equal(d.midTermThresholdPct, 60);
  assert.equal(d.phases.midTermDefense, true);
  assert.deepEqual(d.progress, { formula: 'weighted', tasksPct: 50, journalPct: 50 }, 'weighted stays the default: no school changes silently');
  assert.equal(d.journal.editWindowHours, 48);
  assert.equal(d.journal.dailyReminder, true);
  assert.equal(d.uploads.defaultMaxMb, 10);
  assert.deepEqual(d.uploads.allowedFormats, ['pdf', 'jpg', 'png', 'docx']);
  assert.equal(d.pv.minJurors, 3);
  assert.equal(d.pv.gradeMode, 'mean');
  assert.equal(d.pv.grid.find((c) => c.technical)?.max, 20);
  assert.deepEqual(d.companyAuthorization, { requiredForMidTerm: true, requiredForReport: true });
  assert.equal(d.evaluationSheet.windowDays, 15);

  const s = resolveInternshipSettings({ midTermThresholdPct: 70, phases: { matching: false } });
  assert.equal(s.midTermThresholdPct, 70);
  assert.equal(s.phases.matching, false);
  assert.equal(s.phases.journal, true, 'untouched siblings keep their default');
  assert.equal(s.defaultTeacherQuota, 6, 'a knob the school never touched follows the platform default');
  assert.deepEqual(resolveInternshipSettings({ durationMonths: { min: 9, max: 2 } }), DEFAULT_INTERNSHIP_SETTINGS);
  assert.deepEqual(resolveInternshipSettings({ progress: { tasksPct: 70, journalPct: 20 } }), DEFAULT_INTERNSHIP_SETTINGS, 'weights must total 100');
  assert.deepEqual(resolveInternshipSettings({ midTermThresholdPct: 101 }), DEFAULT_INTERNSHIP_SETTINGS, 'threshold within 0–100');
  assert.deepEqual(resolveInternshipSettings({ pv: { minJurors: 1 } }), DEFAULT_INTERNSHIP_SETTINGS, 'min jurors must cover the required roles');
  assert.equal(resolveInternshipSettings({ progress: { tasksPct: 70, journalPct: 30 } }).progress.tasksPct, 70);
  assert.deepEqual(mergeInternshipSettings({ a: [1, 2] }, { a: [3] }), { a: [3] }, 'arrays replace');
  assert.equal(resolveInternshipSettings({ progress: { formula: 'milestones_by_journal' } }).progress.formula, 'milestones_by_journal', 'the admin picks the formula');
  assert.equal(resolveInternshipSettings({ progress: { formula: 'milestones_by_journal' } }).progress.tasksPct, 50, 'weights keep their defaults beside it');
  assert.deepEqual(resolveInternshipSettings({ progress: { formula: 'by_mood' } }), DEFAULT_INTERNSHIP_SETTINGS, 'unknown formula rejected');
});

test('mail: override per event/lang, html escapes values', () => {
  const s = resolveInternshipSettings({ mail: { templates: { pv_locked: { fr: { subject: 'PV {{studentName}}', body: 'Note {{grade}}' } } } } });
  assert.equal(pickInternshipMailTemplate(s, 'pv_locked').subject, 'PV {{studentName}}');
  assert.match(pickInternshipMailTemplate(s, 'pv_locked', 'en').subject, /finalised/, 'other languages keep the default');
  const m = renderInternshipMail({ subject: 'Hi {{studentName}}\n', body: 'X {{company}} {{nope}}' }, { studentName: 'A', company: '<b>Evil</b>' });
  assert.equal(m.subject, 'Hi A ');
  assert.equal(m.text, 'X <b>Evil</b> ');
  assert.match(m.html, /&lt;b&gt;Evil&lt;\/b&gt;/);
  const branded = renderInternshipMail({ subject: 's', body: 'b https://x.test' }, {}, { schoolName: 'École <A>', color: '#123abc' });
  assert.match(branded.html, /École &lt;A&gt;/);
  assert.match(branded.html, /#123abc/);
  const evil = renderInternshipMail({ subject: 's', body: 'b' }, {}, { schoolName: 'S', color: 'red;background:url(x)' });
  assert.doesNotMatch(evil.html, /url\(x\)/, 'only a strict hex colour reaches the style attribute');
});
