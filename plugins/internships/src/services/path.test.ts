import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCycle, pathLock, PATH_PRESETS, studyYearOf, typeFitsStudent } from './path';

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
  const pfeLic = { cycle: 'Licence', studyYear: 3, programId: null };
  assert.equal(pathLock(pfeLic, { cycle: 'Licence', studyYear: 3, programId: '7' }), null);
  assert.deepEqual(pathLock(pfeLic, { cycle: 'licence', studyYear: 1, programId: '7' }), { opensInYear: 3 });
  assert.deepEqual(pathLock(pfeLic, { cycle: 'Ingenieur', studyYear: 3, programId: '7' }), { otherCycle: 'Licence' });
  assert.equal(pathLock(pfeLic, { cycle: null, studyYear: 3, programId: null }), null, 'unknown cycle: the year decides');
  assert.equal(pathLock(pfeLic, { cycle: 'Licence', studyYear: null, programId: null }), null, 'unknown year: not locked');
  assert.equal(pathLock({ cycle: null, studyYear: null, programId: null }, { cycle: 'Licence', studyYear: 1, programId: null }), null, 'a type off the path is never locked');
});

test('a programme-scoped type only fits that programme', () => {
  assert.equal(typeFitsStudent({ cycle: null, studyYear: 1, programId: '4' }, { cycle: 'Licence', programId: '4' }), true);
  assert.equal(typeFitsStudent({ cycle: null, studyYear: 1, programId: '4' }, { cycle: 'Licence', programId: '5' }), false);
  assert.equal(typeFitsStudent({ cycle: 'Ingénieur', studyYear: 1, programId: null }, { cycle: 'Licence', programId: null }), false);
});

test('the Tunisian preset: three years per cycle, an academic supervisor for the PFE only', () => {
  const set = PATH_PRESETS['tn-university'];
  for (const cycle of ['Licence', 'Ingénieur']) {
    const mine = set.filter((t) => t.cycle === cycle);
    assert.deepEqual(mine.map((t) => t.studyYear), [1, 2, 3]);
    assert.deepEqual(mine.map((t) => t.requiresAcademicSupervisor), [false, false, true]);
    assert.equal(mine[2].pfeWorkflow, true);
    assert.equal(mine[2].period, 's2');
  }
  const ingPfe = set.find((t) => t.code === 'ing-pfe')!;
  assert.deepEqual([ingPfe.minMonths, ingPfe.maxMonths], [4, 6]);
  assert.equal(new Set(set.map((t) => t.code)).size, set.length, 'codes are unique');
});
