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
  computePfePhase,
  computeProgress,
  documentReviewState,
  effectiveDuration,
  effectiveQuota,
  finalReportAllowed,
  midTermGate,
  pvFinalGrade,
  pvLockBlocker,
  pvMissingRoles,
  pvRowEditable,
  quotaAllows,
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

test('mid-term defense: progress strictly above threshold AND company authorization', () => {
  assert.deepEqual(midTermGate(61, 60, true), []);
  assert.deepEqual(midTermGate(60, 60, true), ['progress_below_threshold'], 'equal is not above');
  assert.deepEqual(midTermGate(90, 60, false), ['company_authorization']);
  assert.deepEqual(midTermGate(null, 60, true), ['progress_below_threshold'], 'no milestones = no progress');
  assert.deepEqual(midTermGate(10, 60, false), ['progress_below_threshold', 'company_authorization']);
});

test('final report: blocked until the company authorizes', () => {
  assert.equal(finalReportAllowed(false), false);
  assert.equal(finalReportAllowed(true), true);
});

test('progress: only validated entries count, each milestone once', () => {
  const ms = [{ id: '1', weight: 2 }, { id: '2', weight: 1 }, { id: '3', weight: 1 }];
  const p = computeProgress(ms, [
    { date: '2026-03-02', status: 'approved', milestoneIds: ['1'] },
    { date: '2026-03-03', status: 'submitted', milestoneIds: ['2'] },
    { date: '2026-03-04', status: 'needs_revision', milestoneIds: ['3'] },
    { date: '2026-03-05', status: 'approved', milestoneIds: ['1', 'unknown'] },
  ]);
  assert.equal(p.pct, 50);
  assert.deepEqual(p.series, [{ date: '2026-03-02', pct: 50 }, { date: '2026-03-05', pct: 50 }]);
  assert.equal(p.reachedOn.get('1'), '2026-03-02');
  assert.equal(computeProgress([], []).pct, null);
});

test('documents: any validated version satisfies the kind', () => {
  const s = documentReviewState(['demande', 'convention', 'cahier-charges', 'attestation-assurance'], [
    { kind: 'demande', reviewStatus: 'rejected' },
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
});

test('PV: own row only, nothing after lock', () => {
  const rows = [
    { teacherId: 't1', role: 'president' as const, grade: 15 },
    { teacherId: 't2', role: 'rapporteur' as const, grade: null },
  ];
  assert.equal(pvRowEditable('open', rows, 't2'), true);
  assert.equal(pvRowEditable('open', rows, 't9'), false, 'not on the jury');
  assert.equal(pvRowEditable('open', rows, null), false);
  assert.equal(pvRowEditable('locked', rows, 't1'), false, 'locked is final');
  assert.match(pvLockBlocker('open', rows, ['president', 'rapporteur']) ?? '', /every jury member/);
  assert.equal(pvFinalGrade(rows, 'mean'), null);
  const graded = [rows[0], { ...rows[1], grade: 12.5 }];
  assert.equal(pvLockBlocker('open', graded, ['president', 'rapporteur']), null);
  assert.equal(pvFinalGrade(graded, 'mean'), 13.75);
  assert.deepEqual(pvMissingRoles([rows[0]], ['president', 'rapporteur']), ['rapporteur']);
  assert.match(pvLockBlocker('locked', graded, []) ?? '', /already locked/);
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

test('settings: deep merge over defaults, bad stored value falls back', () => {
  const s = resolveInternshipSettings({ midTermThresholdPct: 70, phases: { matching: false } });
  assert.equal(s.midTermThresholdPct, 70);
  assert.equal(s.phases.matching, false);
  assert.equal(s.phases.journal, true, 'untouched siblings keep their default');
  assert.deepEqual(resolveInternshipSettings({ durationMonths: { min: 9, max: 2 } }), DEFAULT_INTERNSHIP_SETTINGS);
  assert.deepEqual(mergeInternshipSettings({ a: [1, 2] }, { a: [3] }), { a: [3] }, 'arrays replace');
});

test('mail: override per event/lang, html escapes values', () => {
  const s = resolveInternshipSettings({ mail: { templates: { pv_locked: { fr: { subject: 'PV {{studentName}}', body: 'Note {{grade}}' } } } } });
  assert.equal(pickInternshipMailTemplate(s, 'pv_locked').subject, 'PV {{studentName}}');
  assert.match(pickInternshipMailTemplate(s, 'pv_locked', 'en').subject, /finalised/, 'other languages keep the default');
  const m = renderInternshipMail({ subject: 'Hi {{studentName}}\n', body: 'X {{company}} {{nope}}' }, { studentName: 'A', company: '<b>Evil</b>' });
  assert.equal(m.subject, 'Hi A ');
  assert.equal(m.text, 'X <b>Evil</b> ');
  assert.match(m.html, /&lt;b&gt;Evil&lt;\/b&gt;/);
});
