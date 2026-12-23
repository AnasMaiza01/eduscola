/**
 * Copy one academic year's data into another year of the SAME school.
 *
 * The destination is never wiped: a row that already matches is left as it is.
 * Groups name what an administrator can tick. A group pulls in the groups it
 * depends on (grades pull in students and classes) so a copied mark still points
 * at a student and a class in the destination year.
 *
 * Attendance registers, the calendar and internships belong to the year they
 * happened in and are not copied (iteam-university #741-#743). The companies
 * directory is shared by every year, so it needs no copy.
 */
import { z } from 'zod';
import { AcademicYearSchema } from './scheduling';

export const YEAR_COPY_GROUPS = [
  { id: 'teachers', needs: [] },
  { id: 'classes', needs: [] },
  { id: 'classTeachers', needs: ['classes'] },
  // The students alone, without enrolments or requests (#740). They keep their class when classes are copied too.
  { id: 'students', needs: [] },
  { id: 'planning', needs: ['classes'] },
  { id: 'grades', needs: ['students', 'classes'] },
  { id: 'exams', needs: ['students', 'classes'] },
  { id: 'payments', needs: ['students'] },
  { id: 'teacherWork', needs: ['classes'] },
  // The year's own document templates, never the requests (#744).
  { id: 'documents', needs: [] },
  { id: 'results', needs: ['students', 'classes'] },
  { id: 'competencies', needs: ['students'] },
  { id: 'complaints', needs: ['students'] },
] as const;

export const YEAR_COPY_GROUP_IDS = YEAR_COPY_GROUPS.map((g) => g.id);
export type YearCopyGroupId = (typeof YEAR_COPY_GROUPS)[number]['id'];

/** No longer copied. Installed mobile and desktop apps still send these ids: accepted, and ignored. */
export const RETIRED_YEAR_COPY_GROUP_IDS = ['attendance', 'internships', 'calendar'] as const;

const GROUP_BY_ID = new Map(YEAR_COPY_GROUPS.map((g) => [g.id, g]));

/** Selected groups plus the groups they depend on, in catalogue order. */
export function expandYearCopyGroups(selected: readonly string[]): YearCopyGroupId[] {
  if (selected.length === 0) throw new Error('Choose at least one kind of data');
  const want = new Set<YearCopyGroupId>();
  const add = (id: string) => {
    const group = GROUP_BY_ID.get(id as YearCopyGroupId);
    if (!group) throw new Error(`Unknown data group "${id}"`);
    if (want.has(group.id)) return;
    want.add(group.id);
    for (const need of group.needs) add(need);
  };
  for (const id of selected) add(id);
  return YEAR_COPY_GROUPS.map((g) => g.id).filter((id) => want.has(id));
}

export const YearCopyRequestSchema = z
  .object({
    sourceYearId: z.string().regex(/^[0-9]{1,18}$/),
    destinationYearId: z.string().regex(/^[0-9]{1,18}$/).optional(),
    newYear: AcademicYearSchema.optional(),
    groups: z
      .array(z.enum([...RETIRED_YEAR_COPY_GROUP_IDS, ...YEAR_COPY_GROUP_IDS]))
      .transform((ids) => ids.filter((id): id is YearCopyGroupId => GROUP_BY_ID.has(id as YearCopyGroupId)))
      .refine((ids) => ids.length > 0, { message: 'Choose at least one kind of data' }),
  })
  .refine((v) => Boolean(v.destinationYearId) !== Boolean(v.newYear), {
    message: 'Choose an existing academic year or a new one',
  });

export interface YearCopyTableResult {
  table: string;
  copied: number;
  kept: number;
  skipped: number;
}

export interface YearCopyResult {
  sourceYearId: string;
  destinationYearId: string;
  /** Groups that ran, including the ones pulled in as dependencies. */
  groups: YearCopyGroupId[];
  tables: YearCopyTableResult[];
}
