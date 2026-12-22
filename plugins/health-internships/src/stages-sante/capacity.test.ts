import assert from 'node:assert/strict';
import { test } from 'vitest';
import { peakConcurrent, summarizeSeats, type SeatDepartment } from './capacity';

function department(patch: Partial<SeatDepartment> & Pick<SeatDepartment, 'region'>): SeatDepartment {
  return {
    hasConvention: true,
    chefApproved: true,
    hasAuthorization: true,
    maxQuota: 20,
    currentEnrolled: 0,
    ...patch,
  };
}

test('twenty students can share a period, and twenty more fit only when the periods do not overlap', () => {
  const first = Array.from({ length: 20 }, () => ({ start: '2026-01-01', end: '2026-03-31' }));
  const second = Array.from({ length: 20 }, () => ({ start: '2026-04-01', end: '2026-06-30' }));
  assert.equal(peakConcurrent(first), 20);
  assert.equal(peakConcurrent([...first, ...second]), 20);
  assert.equal(peakConcurrent([...first, { start: '2026-03-31', end: '2026-04-02' }]), 21);
});

test('the day after an inclusive end date is free, and the end date itself is not', () => {
  assert.equal(peakConcurrent([
    { start: '2026-05-01', end: '2026-05-10' },
    { start: '2026-05-11', end: '2026-05-20' },
  ]), 1);
  assert.equal(peakConcurrent([
    { start: '2026-05-01', end: '2026-05-10' },
    { start: '2026-05-10', end: '2026-05-12' },
  ]), 2);
});

test('opened regional places and free student seats are not subtracted from each other', () => {
  const summary = summarizeSeats(
    [
      department({ region: 'Tunis', maxQuota: 20, currentEnrolled: 5 }),
      department({ region: 'Sfax', maxQuota: 10, currentEnrolled: 10, hasConvention: false }),
    ],
    [{ region: 'Tunis', maxQuota: 30 }, { region: 'Sfax', maxQuota: 10 }],
    { accepted: 15, pending: 2 },
  );
  assert.equal(summary.authorizedPlaces, 40);
  assert.equal(summary.openedPlaces, 30);
  assert.equal(summary.occupiedSeats, 15);
  assert.equal(summary.availableSeats, 15);
  assert.equal(summary.assignedStudents, 15);
  assert.equal(summary.studentsToAssign, null);
  assert.equal(summary.studentsToAssignReason, 'PLACEMENTS_NOT_YEAR_SCOPED');
  assert.equal(summary.seatsMatchAcceptedPlacements, true);
  assert.equal(summary.regions.find((region) => region.region === 'Sfax')?.availableSeats, 0);
});

test('a region without a cap, or already over its cap, contributes no free seats', () => {
  const summary = summarizeSeats(
    [
      department({ region: 'Ariana', maxQuota: 8, currentEnrolled: 1 }),
      department({ region: 'Tunis', maxQuota: 12, currentEnrolled: 0 }),
    ],
    [{ region: 'Tunis', maxQuota: 10 }],
    { accepted: 1, pending: 0 },
  );
  assert.equal(summary.availableSeats, 0);
  assert.equal(summary.authorizedPlaces, 10);
  assert.equal(summary.authorizedPlacesComplete, false);
  assert.equal(summary.regions.find((region) => region.region === 'Ariana')?.status, 'missing');
  assert.equal(summary.regions.find((region) => region.region === 'Tunis')?.status, 'over_cap');
  assert.equal(summary.seatsMatchAcceptedPlacements, true);
});

test('no recorded cap is not reported as zero authorised places', () => {
  const summary = summarizeSeats(
    [department({ region: 'Tunis' })],
    [],
    { accepted: 0, pending: 0 },
  );
  assert.equal(summary.authorizedPlaces, null);
  assert.equal(summary.availableSeats, 0);
});

test('peak occupancy of five thousand intervals stays within a small budget', () => {
  const assignments = Array.from({ length: 5000 }, (_, index) => {
    const start = index % 2 === 0 ? '2026-01-01' : '2026-07-01';
    const end = index % 2 === 0 ? '2026-03-31' : '2026-09-30';
    return { start, end };
  });
  const started = performance.now();
  const peak = peakConcurrent(assignments);
  const elapsed = performance.now() - started;
  assert.equal(peak, 2500);
  assert.ok(elapsed < 200, `peakConcurrent took ${elapsed.toFixed(1)} ms`);
  console.log(`capacity peakConcurrent n=5000 ${elapsed.toFixed(1)} ms`);
});
