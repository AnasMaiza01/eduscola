/**
 * Capacity figures for clinical internships.
 *
 * Verified from the existing placement path (do not treat the two units as the same number):
 *
 * - A regional cap (`drs_region_quotas.max_quota`) limits the SUM of department
 *   `max_quota` in that region — opened places, not students on the ward.
 * - A department seat is held by an `accepted` placement until that placement is
 *   completed or cancelled (`current_enrolled`). Dates do not free the seat.
 *   `pending`, `refused` and `cancelled` hold nothing. A missing regional cap,
 *   a missing convention, or a missing head-of-department authorisation blocks
 *   new seats even when `max_quota` still has room.
 *
 * Interval overlap is a separate calculator. It is not the seat counter.
 * Inclusive date-only bounds: the end day is occupied; the next day is free.
 */

export const OCCUPANCY_COUNTING = 'accepted_seat' as const;

export interface SeatDepartment {
  region: string;
  hasConvention: boolean;
  chefApproved: boolean;
  hasAuthorization: boolean;
  maxQuota: number;
  currentEnrolled: number;
}

export interface RegionCap {
  region: string;
  maxQuota: number;
}

export interface RegionCapacity {
  region: string;
  /** Opened-place cap. Null when this region has no recorded authorisation. */
  authorized: number | null;
  opened: number;
  occupied: number;
  availableSeats: number;
  status: 'missing' | 'within_cap' | 'over_cap';
}

export interface SeatSummary {
  occupancyCounting: typeof OCCUPANCY_COUNTING;
  /** Sum of recorded regional caps. Null when none exist — never a fake zero. */
  authorizedPlaces: number | null;
  /** False when a region that has departments has no cap, or a cap is already exceeded. */
  authorizedPlacesComplete: boolean;
  openedPlaces: number;
  occupiedSeats: number;
  availableSeats: number;
  assignedStudents: number;
  pendingStudents: number;
  /** Placements are not stored per academic year, so this is not invented. */
  studentsToAssign: null;
  studentsToAssignReason: 'PLACEMENTS_NOT_YEAR_SCOPED';
  /** True when accepted placements and the seat counter describe the same students. */
  seatsMatchAcceptedPlacements: boolean;
  regions: RegionCapacity[];
}

export interface DatedAssignment {
  start: string;
  end: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Inclusive date-only intervals overlap. The day after `end` does not. */
export function intervalsOverlap(left: DatedAssignment, right: DatedAssignment): boolean {
  return left.start <= right.end && right.start <= left.end;
}

/**
 * Highest number of assignments occupied on the same day.
 * Each interval is inclusive. Empty or inverted ranges are ignored.
 */
export function peakConcurrent(assignments: DatedAssignment[]): number {
  const events: Array<[string, number]> = [];
  for (const item of assignments) {
    if (!isDay(item.start) || !isDay(item.end) || item.start > item.end) continue;
    events.push([item.start, 1]);
    events.push([nextDay(item.end), -1]);
  }
  events.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]);
  let current = 0;
  let peak = 0;
  for (const [, delta] of events) {
    current += delta;
    if (current > peak) peak = current;
  }
  return peak;
}

function nextDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, date + 1));
  const y = value.getUTCFullYear();
  const m = String(value.getUTCMonth() + 1).padStart(2, '0');
  const d = String(value.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function summarizeSeats(
  departments: SeatDepartment[],
  caps: RegionCap[],
  placements: { accepted: number; pending: number },
): SeatSummary {
  const capByRegion = new Map<string, number>();
  for (const cap of caps) {
    if (Number.isSafeInteger(cap.maxQuota) && cap.maxQuota >= 0) capByRegion.set(cap.region, cap.maxQuota);
  }
  const regions = new Map<string, { opened: number; occupied: number; available: number }>();
  const ensure = (region: string) => {
    let row = regions.get(region);
    if (!row) {
      row = { opened: 0, occupied: 0, available: 0 };
      regions.set(region, row);
    }
    return row;
  };
  for (const cap of capByRegion.keys()) ensure(cap);
  for (const department of departments) ensure(department.region);

  for (const department of departments) {
    const row = ensure(department.region);
    const maxQuota = Math.max(0, department.maxQuota);
    const enrolled = Math.max(0, department.currentEnrolled);
    row.opened += maxQuota;
    row.occupied += enrolled;
  }
  for (const [region, row] of regions) {
    const cap = capByRegion.get(region);
    const blocked = cap === undefined || row.opened > cap;
    if (blocked) continue;
    for (const department of departments) {
      if (department.region !== region) continue;
      if (!department.hasConvention || !department.chefApproved || !department.hasAuthorization) continue;
      row.available += Math.max(0, department.maxQuota - department.currentEnrolled);
    }
  }

  const regionRows: RegionCapacity[] = [...regions.entries()]
    .map(([region, row]) => {
      const authorized = capByRegion.has(region) ? capByRegion.get(region)! : null;
      const status: RegionCapacity['status'] = authorized === null
        ? 'missing'
        : row.opened > authorized
          ? 'over_cap'
          : 'within_cap';
      return {
        region,
        authorized,
        opened: row.opened,
        occupied: row.occupied,
        availableSeats: row.available,
        status,
      };
    })
    .sort((a, b) => a.region.localeCompare(b.region));

  const withDepartments = new Set(departments.map((department) => department.region));
  const authorizedPlaces = capByRegion.size ? [...capByRegion.values()].reduce((sum, value) => sum + value, 0) : null;
  const incomplete = [...withDepartments].some((region) => {
    const cap = capByRegion.get(region);
    if (cap === undefined) return true;
    const opened = regions.get(region)?.opened ?? 0;
    return opened > cap;
  });

  return {
    occupancyCounting: OCCUPANCY_COUNTING,
    authorizedPlaces,
    authorizedPlacesComplete: !incomplete && authorizedPlaces !== null,
    openedPlaces: regionRows.reduce((sum, row) => sum + row.opened, 0),
    occupiedSeats: regionRows.reduce((sum, row) => sum + row.occupied, 0),
    availableSeats: regionRows.reduce((sum, row) => sum + row.availableSeats, 0),
    assignedStudents: placements.accepted,
    pendingStudents: placements.pending,
    studentsToAssign: null,
    studentsToAssignReason: 'PLACEMENTS_NOT_YEAR_SCOPED',
    seatsMatchAcceptedPlacements: regionRows.reduce((sum, row) => sum + row.occupied, 0) === placements.accepted,
    regions: regionRows,
  };
}
