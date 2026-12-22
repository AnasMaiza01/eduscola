import assert from 'node:assert/strict';
import { test } from 'vitest';
import { stagePeriodIssue, stageNextStatus } from '@eduscola/contracts';
import { normalizeCycle, pathLock, PATH_PRESETS, studyYearOf } from './path';

test('the year is read from the class/cohort level, else from a student year that is a level', () => {
  assert.deepEqual(studyYearOf('L2', null), { level: 'L2', year: 2 });
  assert.deepEqual(studyYearOf('3A', '2024-2025'), { level: '3A', year: 3 });
  assert.deepEqual(studyYearOf('2ème année', null), { level: '2ème année', year: 2 });
  assert.deepEqual(studyYearOf(null, '1'), { level: '1', year: 1 });
  assert.deepEqual(studyYearOf(null, '2024-2025'), { level: null, year: null }, 'an academic year is not a level');
  assert.deepEqual(studyYearOf('Tronc commun', null), { level: 'Tronc commun', year: null });
});

test('cycles compare without case or accents', () => {
  assert.equal(normalizeCycle(' Ingénieur '), normalizeCycle('ingenieur'));
  assert.notEqual(normalizeCycle('Licence'), normalizeCycle('Ingénieur'));
});

test('a type opens only to its year and cycle; missing records never lock', () => {
  const pfeLic = { cycle: 'Licence', studyYear: 3 };
  assert.equal(pathLock(pfeLic, { cycle: 'Licence', studyYear: 3 }), null);
  assert.deepEqual(pathLock(pfeLic, { cycle: 'licence', studyYear: 1 }), { opensInYear: 3 });
  assert.deepEqual(pathLock(pfeLic, { cycle: 'Ingenieur', studyYear: 3 }), { otherCycle: 'Licence' });
  assert.equal(pathLock(pfeLic, { cycle: null, studyYear: 3 }), null, 'unknown cycle: the year decides');
  assert.equal(pathLock(pfeLic, { cycle: 'Licence', studyYear: null }), null, 'unknown year: not locked');
  assert.equal(pathLock({ cycle: null, studyYear: null }, { cycle: 'Licence', studyYear: 1 }), null, 'a type off the path is never locked');
});

test('the Tunisian preset: three years per cycle, an academic supervisor and a defence for the PFE only', () => {
  const set = PATH_PRESETS['tn-university'];
  for (const cycle of ['Licence', 'Ingénieur']) {
    const mine = set.filter((t) => t.cycle === cycle);
    assert.deepEqual(mine.map((t) => t.studyYear), [1, 2, 3]);
    assert.deepEqual(mine.map((t) => t.requiresAcademic), [false, false, true]);
    assert.deepEqual(mine.map((t) => t.hasDefence), [false, false, true]);
    assert.deepEqual(mine.map((t) => t.period), ['summer', 'summer', 's2']);
  }
  const ingPfe = set.find((t) => t.code === 'ing-pfe')!;
  assert.deepEqual([ingPfe.minMonths, ingPfe.maxMonths], [4, 6]);
  const tech = set.find((t) => t.code === 'ing-technicien')!;
  assert.deepEqual([tech.minMonths, tech.maxMonths], [1, null], '« 1 mois min » has no maximum');
  assert.equal(new Set(set.map((t) => t.code)).size, set.length, 'codes are unique');
});

test('durations are whole months with one day of slack', () => {
  assert.equal(stagePeriodIssue('2026-07-01', '2026-07-31', 1, 1), null);
  assert.equal(stagePeriodIssue('2026-07-01', '2026-08-01', 1, 1), null);
  assert.deepEqual(stagePeriodIssue('2026-07-01', '2026-08-02', 1, 1), { tooLong: 1 });
  assert.deepEqual(stagePeriodIssue('2026-07-01', '2026-07-20', 1, 1), { tooShort: 1 });
  assert.equal(stagePeriodIssue('2027-02-01', '2027-07-31', 4, 6), null);
  assert.deepEqual(stagePeriodIssue('2027-02-01', '2027-05-15', 4, 6), { tooShort: 4 });
  assert.equal(stagePeriodIssue('2026-01-31', '2026-02-28', 1, null), null, 'month ends clamp');
});

test('the status graph', () => {
  assert.equal(stageNextStatus('draft', 'submit'), 'submitted');
  assert.equal(stageNextStatus('submitted', 'validate'), 'validated');
  assert.equal(stageNextStatus('returned', 'submit'), 'submitted');
  assert.equal(stageNextStatus('validated', 'withdraw'), null, 'a validated internship is cancelled by the office, not withdrawn');
  assert.equal(stageNextStatus('rejected', 'submit'), null);
  assert.equal(stageNextStatus('completed', 'reopen'), 'validated');
});
