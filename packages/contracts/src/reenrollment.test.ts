import { describe, expect, test } from 'vitest';
import {
  findProgressionCycle, levelKey, levelOfLabel, ReEnrollSchema, resolveProgression, SaveLevelProgressionsSchema,
  type ProgressionData, type ProgressionLevel, missingYearLabels } from './reenrollment';

const level = (id: string, programId: string, labels: string[], next: string | null = null, end = false): ProgressionLevel => ({ id, programId, labels, nextLevelId: next, end });

/** TC = common core, GL and BI = specialisations, PREPA = preparatory cycle feeding TC. */
const levels: ProgressionLevel[] = [
  level('1', 'TC', ['1A', '1'], '2'),
  level('2', 'GL', ['2A'], '3'),
  level('3', 'GL', ['3A'], null, true),
  level('4', 'BI', ['2A']),
  level('5', 'PREPA', ['2'], '1'),
  level('6', 'OLD', ['M1'], '7'),
  level('7', 'GONE', ['M2']),
];
const data: ProgressionData = {
  levels,
  activePrograms: new Set(['TC', 'GL', 'BI', 'PREPA', 'OLD', 'SEC', 'NET']),
  classLabels: new Map([['SEC', ['2a']], ['NET', ['2A', '2']], ['TC', ['1A', '1', 'L1']]]),
};
const go = (programId: string | null, lvl: string | null, programOverride?: string) => resolveProgression({ programId, level: lvl, programOverride }, data);

describe('level identity', () => {
  test('case and spacing do not make two labels; nothing else is read from a label', () => {
    expect(levelKey('  1a ')).toBe(levelKey('1A'));
    expect(levelKey('L 1')).not.toBe(levelKey('L1'));
    expect(levelKey('1')).not.toBe(levelKey('1A'));
  });
  test('a label names a level only once the school attached it', () => {
    expect(levelOfLabel(levels, 'TC', '1')?.id).toBe('1');
    expect(levelOfLabel(levels, 'TC', 'L1')).toBeNull();
    expect(levelOfLabel(levels, 'GL', '1A')).toBeNull();
  });
});

describe('resolveProgression', () => {
  test('standard progression, within a programme', () => {
    expect(go('GL', '2A')).toEqual({ status: 'ready', target: { programId: 'GL', levelId: '3', labels: ['3A'] } });
  });
  test('an alias follows the rule of its level', () => {
    expect(go('TC', '1')).toEqual(go('TC', '1a'));
  });
  test('across programmes and cycles', () => {
    expect(go('PREPA', '2')).toEqual({ status: 'ready', target: { programId: 'TC', levelId: '1', labels: ['1A', '1'] } });
    expect(go('TC', '1A')).toMatchObject({ status: 'ready', target: { programId: 'GL', levelId: '2' } });
  });
  test('end of curriculum is never re-enrolled', () => {
    expect(go('GL', '3A')).toEqual({ status: 'final_year' });
  });
  test('a missing rule blocks: unattached label, or level with no next level', () => {
    expect(go('TC', 'L1')).toEqual({ status: 'missing_rule' });
    expect(go('BI', '2A')).toEqual({ status: 'missing_rule' });
    expect(go('GL', '4A')).toEqual({ status: 'missing_rule' });
  });
  test('no programme or no level: unknown, not guessed', () => {
    expect(go(null, '1A')).toEqual({ status: 'unknown_level' });
    expect(go('TC', null)).toEqual({ status: 'unknown_level' });
  });
  test('a rule into a deleted programme is invalid', () => {
    expect(go('OLD', 'M1')).toEqual({ status: 'invalid_rule' });
  });
  test('target programme: accepted when it has the configured level, by its level or by an unattached class label', () => {
    expect(go('TC', '1A', 'BI')).toEqual({ status: 'ready', target: { programId: 'BI', levelId: '4', labels: ['2A'] } });
    expect(go('TC', '1A', 'SEC')).toEqual({ status: 'ready', target: { programId: 'SEC', levelId: null, labels: ['2a'] } });
    expect(go('TC', '1A', 'GL')).toEqual(go('TC', '1A'));
  });
  test('target programme: refused when it lacks the level, is unknown, or the source has no rule', () => {
    expect(go('TC', '1A', 'PREPA')).toEqual({ status: 'program_conflict' });
    expect(go('TC', '1A', 'NOPE')).toEqual({ status: 'program_conflict' });
    expect(go('BI', '2A', 'GL')).toEqual({ status: 'missing_rule' });
  });
  test('target programme: refused when two of its levels could be meant', () => {
    const twice: ProgressionData = { ...data, levels: [...levels.filter((l) => l.id !== '2'), level('2', 'GL', ['2A', '2'], '3'), level('8', 'NET', ['2A']), level('9', 'NET', ['2'])] };
    expect(resolveProgression({ programId: 'TC', level: '1A', programOverride: 'NET' }, twice)).toEqual({ status: 'program_conflict' });
  });
});

describe('a next level the programme itself has no class at (feedback #755)', () => {
  // CORE teaches years 1 and 2; its year 3 exists only as the next level of year 2. SPEC teaches year 3.
  const core: ProgressionData = {
    levels: [level('20', 'CORE', ['Year 2'], '21'), level('21', 'CORE', ['Year 3']), level('22', 'SPEC', ['year 3'], null, true)],
    activePrograms: new Set(['CORE', 'SPEC', 'BARE']),
    classLabels: new Map([['CORE', ['Year 1', 'Year 2']], ['SPEC', ['year 3']], ['BARE', ['Year 1']]]),
  };
  const from = { programId: 'CORE', level: 'Year 2' };
  test('is not an enrolment into that programme: the target programme has to be chosen', () => {
    expect(resolveProgression(from, core)).toEqual({ status: 'program_conflict' });
    expect(resolveProgression({ ...from, programOverride: 'CORE' }, core)).toEqual({ status: 'program_conflict' });
  });
  test('leads to the chosen programme when it has the level, and only then', () => {
    expect(resolveProgression({ ...from, programOverride: 'SPEC' }, core)).toMatchObject({ status: 'ready', target: { programId: 'SPEC', levelId: '22' } });
    expect(resolveProgression({ ...from, programOverride: 'BARE' }, core)).toEqual({ status: 'program_conflict' });
  });
  test('is an ordinary next level once the programme has a class at it', () => {
    const opened = { ...core, classLabels: new Map([['CORE', ['Year 2', 'YEAR 3']]]) };
    expect(resolveProgression(from, opened)).toMatchObject({ status: 'ready', target: { programId: 'CORE', levelId: '21' } });
  });
});

describe('findProgressionCycle', () => {
  test('a chain has none', () => {
    expect(findProgressionCycle(new Map([['1', '2'], ['2', '3'], ['3', null]]))).toBeNull();
  });
  test('a loop is found wherever the walk starts', () => {
    expect(findProgressionCycle(new Map([['0', '1'], ['1', '2'], ['2', '3'], ['3', '1']]))?.sort()).toEqual(['1', '2', '3']);
    expect(findProgressionCycle(new Map([['1', '1']]))).toEqual(['1']);
  });
});

describe('request shapes', () => {
  test('a typed level is no longer accepted', () => {
    expect(ReEnrollSchema.safeParse({ studentIds: ['1'], targetAcademicYearId: '2', levelMode: 'custom', level: '2A' }).success).toBe(false);
    expect(ReEnrollSchema.parse({ studentIds: ['1'], targetAcademicYearId: '2' }).levelMode).toBe('next');
  });
  test('a rule is end of curriculum or a next level, not both', () => {
    const source = { levelId: '1' };
    expect(SaveLevelProgressionsSchema.safeParse({ rules: [{ source, end: true, target: { levelId: '2' } }] }).success).toBe(false);
    expect(SaveLevelProgressionsSchema.safeParse({ rules: [{ source, target: { programId: 'GL', label: '2A' } }] }).success).toBe(true);
    expect(SaveLevelProgressionsSchema.safeParse({ rules: [] }).success).toBe(false);
  });
});

test('years below a programme\'s highest are filled in the school\'s own wording (feedback #758)', () => {
  const school = ['1', '1ère année', '2ème année'];
  expect(missingYearLabels(['3ème année'], [], school)).toEqual(['1ère année', '2ème année']);
  expect(missingYearLabels(['3ème année'], ['1ère année'], [])).toEqual(['2ème année']);
  expect(missingYearLabels(['1', '2'], [], school)).toEqual([]);
  expect(missingYearLabels(['12'], [], school)).toEqual([]);
});

test('a programme lists the years of its duration, even above the classes it has (feedback #759)', () => {
  const school = ['1ère année', '2ème année', '3ème année'];
  expect(missingYearLabels(['1ère année'], [], school, 3)).toEqual(['2ème année', '3ème année']);
  expect(missingYearLabels(['1ère année', '2ème année'], [], school, 2)).toEqual([]);
  expect(missingYearLabels([], [], school, 3)).toEqual([]);
});
