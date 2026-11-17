import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeProgress,
  evaluationSheetOpen,
  evaluationSheetOpensOn,
  isoWeekday,
  journalEntryEditable,
  previousWorkingDay,
  workingDaysBetween,
} from './progress';

const MON_FRI = [1, 2, 3, 4, 5];
const W = { tasksPct: 50, journalPct: 50 };

test('working days: ISO weekdays, both ends inclusive', () => {
  assert.equal(isoWeekday('2026-11-16'), 1, 'a Monday');
  assert.equal(isoWeekday('2026-11-22'), 7, 'a Sunday');
  assert.deepEqual(workingDaysBetween('2026-11-13', '2026-11-17', MON_FRI), ['2026-11-13', '2026-11-16', '2026-11-17']);
  assert.equal(workingDaysBetween('2026-11-13', '2026-11-17', [1, 2, 3, 4, 5, 6]).length, 4, 'a school working on Saturdays');
  assert.deepEqual(workingDaysBetween('2026-11-17', '2026-11-13', MON_FRI), [], 'reversed period');
  assert.equal(previousWorkingDay('2026-11-16', MON_FRI), '2026-11-13', 'Monday reminds about Friday');
  assert.equal(previousWorkingDay('2026-11-18', MON_FRI), '2026-11-17');
});

test('progress = tasks rate × weight + journal rate × weight', () => {
  // 10 working days (2 weeks), 4 entries, tasks 3 of 4 weight validated.
  const p = computeProgress({
    tasks: [{ id: 'a', weight: 3, validatedOn: '2026-11-10' }, { id: 'b', weight: 1, validatedOn: null }],
    entryDates: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-07' /* a Saturday: ignored */],
    start: '2026-11-02', end: '2026-11-13', today: '2026-11-11', weights: W, workingDays: MON_FRI,
  });
  assert.equal(p.expectedDays, 10);
  assert.equal(p.filledDays, 4);
  assert.equal(p.tasksPct, 75);
  assert.equal(p.journalPct, 40);
  assert.equal(p.pct, 57.5);
  assert.equal(p.calendar.find((d) => d.date === '2026-11-06')?.status, 'missing');
  assert.equal(p.calendar.find((d) => d.date === '2026-11-12')?.status, 'upcoming');
  assert.equal(p.calendar.find((d) => d.date === '2026-11-02')?.status, 'filled');
  assert.deepEqual(p.series.map((x) => x.date), ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-10']);
  assert.equal(p.series[p.series.length - 1].pct, 57.5, 'the history ends at the current value');
});

test('progress: weights are configuration; no task planned = 0 % tasks', () => {
  const base = { entryDates: ['2026-11-02'], start: '2026-11-02', end: '2026-11-06', today: '2026-11-03', workingDays: MON_FRI };
  assert.equal(computeProgress({ ...base, tasks: [], weights: W }).pct, 10);
  assert.equal(computeProgress({ ...base, tasks: [], weights: { tasksPct: 0, journalPct: 100 } }).pct, 20);
  assert.equal(computeProgress({ ...base, tasks: [{ id: 'x', weight: 1, validatedOn: '2026-11-02' }], weights: { tasksPct: 100, journalPct: 0 } }).pct, 100);
});

test('progress: just under / exactly at a 60 % threshold', () => {
  const days = workingDaysBetween('2026-11-02', '2026-11-13', MON_FRI);
  const at = computeProgress({ tasks: [{ id: 'a', weight: 1, validatedOn: '2026-11-05' }], entryDates: days.slice(0, 2), start: '2026-11-02', end: '2026-11-13', today: '2026-11-13', weights: W, workingDays: MON_FRI });
  assert.equal(at.pct, 60, '100 % tasks × 50 + 20 % journal × 50');
  const under = computeProgress({ tasks: [{ id: 'a', weight: 1, validatedOn: '2026-11-05' }], entryDates: days.slice(0, 1), start: '2026-11-02', end: '2026-11-13', today: '2026-11-13', weights: W, workingDays: MON_FRI });
  assert.equal(under.pct, 55);
});

test('journal entry: editable for the window, then locked unless unlocked', () => {
  const created = '2026-11-10T08:00:00Z';
  const at = (h: number) => new Date(Date.parse(created) + h * 3_600_000);
  assert.equal(journalEntryEditable({ createdAt: created, now: at(47), windowHours: 48, unlockedUntil: null, status: 'submitted' }), true);
  assert.equal(journalEntryEditable({ createdAt: created, now: at(49), windowHours: 48, unlockedUntil: null, status: 'submitted' }), false, 'locked after 48 h');
  assert.equal(journalEntryEditable({ createdAt: created, now: at(49), windowHours: 48, unlockedUntil: at(50).toISOString(), status: 'submitted' }), true, 'an Admin unlocked it');
  assert.equal(journalEntryEditable({ createdAt: created, now: at(60), windowHours: 48, unlockedUntil: at(50).toISOString(), status: 'submitted' }), false, 'the unlock expired');
  assert.equal(journalEntryEditable({ createdAt: created, now: at(200), windowHours: 48, unlockedUntil: null, status: 'needs_revision' }), true, 'sent back for revision');
  assert.equal(journalEntryEditable({ createdAt: created, now: at(1), windowHours: 48, unlockedUntil: null, status: 'approved' }), false, 'validated = final');
});

test('evaluation sheet: only in the last N days of the stage', () => {
  assert.equal(evaluationSheetOpensOn('2026-06-30', 15), '2026-06-16');
  assert.equal(evaluationSheetOpen('2026-06-15', '2026-06-30', 15), false);
  assert.equal(evaluationSheetOpen('2026-06-16', '2026-06-30', 15), true);
  assert.equal(evaluationSheetOpen('2026-07-05', '2026-06-30', 15), true, 'still accepted after the end (closing)');
  assert.equal(evaluationSheetOpensOn('2026-06-30', 0), null, '0 = any time');
  assert.equal(evaluationSheetOpen('2026-01-01', '2026-06-30', 0), true);
});
