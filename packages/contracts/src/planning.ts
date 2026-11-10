import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';
import { WEEK_PARITIES } from './scheduling';

/**
 * Planning — "séances" (weekly class sessions).
 *
 * A séance is a RECURRING WEEKLY TEMPLATE, not a one-off event: it says
 * "Monday 09:00–10:30, Maths, Prof. Dupont, Classe A, Salle 101", bounded by an
 * academic year and optionally by a narrower validity window. The weekly grid
 * EXPANDS those templates onto the concrete dates of the week being viewed
 * (`weekPlanning`), which is where holidays and per-date cancellations apply.
 *
 * Deliberately NOT modelled here: one-off dated sessions. An exam or a catch-up
 * belongs to the exams module or to `scheduling__timetable_slot.specific_date`;
 * duplicating that here would give the tenant two answers to "what runs today".
 *
 * ## Day numbering
 *
 * `dayOfWeek` is 1 = Monday … 7 = Sunday.
 *
 * This DIFFERS from `scheduling__timetable_slot.day_of_week`, which is
 * 0 = Monday … 6 = Sunday. The two tables share no rows and nothing ever copies
 * a day number between them, so the divergence is contained — but never move a
 * day_of_week from one to the other without shifting it by one.
 */

/** What an online séance shows where a room would be. */
export const ONLINE_SEANCE_LABEL = 'En ligne (Teams)';

/** Day labels, index = `dayOfWeek - 1`. */
export const SEANCE_DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'] as const;

/** How a conflict was caused. A person cannot be in two places; a room cannot hold two groups. */
export const SEANCE_CONFLICT_KINDS = ['professeur', 'classe', 'salle'] as const;
export type SeanceConflictKind = (typeof SEANCE_CONFLICT_KINDS)[number];

const timeString = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'heure attendue au format HH:MM');
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date attendue au format YYYY-MM-DD');

/**
 * Compare two HH:MM time strings for ordering, treating "00:00" as midnight =
 * end of day (i.e. "24:00") when used as an end time.  This lets a
 * health-school late session like 21:00–00:00 pass validation while still
 * rejecting the nonsensical case where start equals end.
 */
function timeOrderOk(start: string, end: string): boolean {
  const normalEnd = end === '00:00' ? '24:00' : end;
  return normalEnd > start;
}

// ------------------------------------------------------------------ create ---

export const CreateSeanceSchema = blankToUndefined(
  z
    .object({
      /**
       * The course (courses__course) — or omitted when the séance uses a
       * PERSONALISED subject (`matiereLabel`) that does not exist in Pédagogiques.
       * Exactly one of the two must be supplied.
       */
      matiereId: z.string().min(1).optional(), // courses__course
      /** Free-text subject name for a personalised teaching that has no course record. */
      matiereLabel: z.string().trim().min(1).max(120).optional(),
      professeurId: z.string().min(1).optional(), // teachers__teacher (optional, feedback #27)
      classeId: z.string().min(1), // classes__class (or cohort)
      academicYearId: z.string().min(1), // scheduling__academic_year
      salleId: z.string().min(1).optional(), // scheduling__room
      /**
       * The séance runs ONLINE (Teams), in no physical room. Overrides `salleId`
       * (it is stored empty) and takes no part in room-conflict checks.
       */
      online: z.boolean().optional(),
      dayOfWeek: z.number().int().min(1).max(7),
      startTime: timeString,
      endTime: timeString,
      weekParity: z.enum(WEEK_PARITIES).default('all'),
      /** Narrower than the academic year, when a séance only runs part of it. */
      validFrom: dateString.optional(),
      validTo: dateString.optional(),
      notes: z.string().max(2000).optional(),
      /**
       * Save even though the séance clashes with an existing one. The default is
       * to REFUSE and hand back the clashing séances so the user can see them;
       * `force` is what the "Enregistrer quand même" button sends. A forced
       * séance is still recorded as a real conflict by `checkConflicts`, so the
       * grid keeps flagging it rather than pretending it is fine.
       */
      force: z.boolean().optional(),
    })
    .refine((v) => timeOrderOk(v.startTime, v.endTime), { message: "l'heure de fin doit suivre l'heure de début", path: ['endTime'] })
    .refine((v) => !!v.matiereId || !!v.matiereLabel, { message: 'la matière est requise', path: ['matiereId'] })
    .refine((v) => !v.validFrom || !v.validTo || v.validFrom <= v.validTo, {
      message: 'la date de fin doit suivre la date de début',
      path: ['validTo'],
    }),
);
export type CreateSeanceDto = z.infer<typeof CreateSeanceSchema>;

// ------------------------------------------------------------------ update ---

export const UpdateSeanceSchema = z
  .object({
    matiereId: z.string().min(1).nullable().optional(),
    /** Personalised subject; `null` clears it. See {@link CreateSeanceSchema}. */
    matiereLabel: z.string().trim().min(1).max(120).nullable().optional(),
    professeurId: z.string().min(1).nullable().optional(),
    classeId: z.string().min(1).optional(),
    academicYearId: z.string().min(1).optional(),
    salleId: z.string().min(1).nullable().optional(),
    online: z.boolean().optional(),
    dayOfWeek: z.number().int().min(1).max(7).optional(),
    startTime: timeString.optional(),
    endTime: timeString.optional(),
    weekParity: z.enum(WEEK_PARITIES).optional(),
    validFrom: dateString.nullable().optional(),
    validTo: dateString.nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    force: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'force' && v[k as keyof typeof v] !== undefined), {
    message: 'au moins un champ est requis',
  })
  .refine((v) => v.startTime === undefined || v.endTime === undefined || timeOrderOk(v.startTime, v.endTime), {
    message: "l'heure de fin doit suivre l'heure de début",
    path: ['endTime'],
  });
export type UpdateSeanceDto = z.infer<typeof UpdateSeanceSchema>;

// ----------------------------------------------------------------- queries ---

/** Filters accepted by `listSeances` and `weekPlanning`, ANDed together. */
export const GetSeancesSchema = z.object({
  academicYearId: z.string().min(1).optional(),
  classeId: z.string().min(1).optional(),
  professeurId: z.string().min(1).optional(),
  matiereId: z.string().min(1).optional(),
  salleId: z.string().min(1).optional(),
  dayOfWeek: z.number().int().min(1).max(7).optional(),
});
export type GetSeancesDto = z.infer<typeof GetSeancesSchema>;

/** The grid feed: expand the matching séances onto one concrete week. */
export const WeekPlanningSchema = GetSeancesSchema.extend({
  /** Any date inside the week; the server snaps it back to that week's Monday. */
  weekStart: dateString,
  /** Include Saturday and Sunday columns. */
  includeWeekend: z.boolean().optional(),
});
export type WeekPlanningDto = z.infer<typeof WeekPlanningSchema>;

export const DuplicateSeanceSchema = blankToUndefined(
  z.object({
    id: z.string().min(1),
    /** Where the copy goes. Omitted fields are inherited from the original. */
    dayOfWeek: z.number().int().min(1).max(7).optional(),
    startTime: timeString.optional(),
    endTime: timeString.optional(),
    weekParity: z.enum(WEEK_PARITIES).optional(),
    force: z.boolean().optional(),
  }),
);
export type DuplicateSeanceDto = z.infer<typeof DuplicateSeanceSchema>;

/** Conflict preview — the create payload, minus the intent to save. */
export const CheckSeanceConflictsSchema = blankToUndefined(
  z.object({
    academicYearId: z.string().min(1),
    professeurId: z.string().min(1).optional(),
    classeId: z.string().min(1).optional(),
    salleId: z.string().min(1).optional(),
    dayOfWeek: z.number().int().min(1).max(7),
    startTime: timeString,
    endTime: timeString,
    weekParity: z.enum(WEEK_PARITIES).default('all'),
    validFrom: dateString.optional(),
    validTo: dateString.optional(),
    /** Omit this séance from the check — used when editing it. */
    excludeSeanceId: z.string().min(1).optional(),
  }),
);
export type CheckSeanceConflictsDto = z.infer<typeof CheckSeanceConflictsSchema>;

/**
 * Cancel ONE occurrence of a recurring séance (a class that did not happen on
 * one specific date) without touching the weekly template.
 */
export const CancelSeanceOccurrenceSchema = blankToUndefined(
  z.object({
    seanceId: z.string().min(1),
    date: dateString,
    reason: z.string().max(500).optional(),
  }),
);
export type CancelSeanceOccurrenceDto = z.infer<typeof CancelSeanceOccurrenceSchema>;

export const RestoreSeanceOccurrenceSchema = z.object({
  seanceId: z.string().min(1),
  date: dateString,
});
export type RestoreSeanceOccurrenceDto = z.infer<typeof RestoreSeanceOccurrenceSchema>;

// ------------------------------------------------------------------- slots ---

/**
 * Séance time slots (feedback #481): the school's named teaching periods
 * ("Séance 1 · 08:30–10:00"), one set for Monday–Friday and one for Saturday.
 * Picking a slot in the séance form fills the start and end time; the form also
 * allows a custom time, so a slot is a shortcut, never a constraint — a séance
 * still stores plain start/end times and does not reference its slot.
 */
export const SEANCE_SLOT_GROUPS = ['weekdays', 'saturday'] as const;
export type SeanceSlotGroup = (typeof SEANCE_SLOT_GROUPS)[number];

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:MM');

export const SeanceSlotSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    dayGroup: z.enum(SEANCE_SLOT_GROUPS),
    startTime: HHMM,
    endTime: HHMM,
  })
  .refine((v) => v.startTime < v.endTime, { message: 'endTime must be after startTime', path: ['endTime'] });
export type SeanceSlotDto = z.infer<typeof SeanceSlotSchema>;

/** Replace the school's whole slot list (an empty list restores the built-in defaults). */
export const SetSeanceSlotsSchema = z.object({ slots: z.array(SeanceSlotSchema).max(40) });
export type SetSeanceSlotsDto = z.infer<typeof SetSeanceSlotsSchema>;

export interface SeanceSlotResponse extends SeanceSlotDto {
  /** Position in its group, 1-based. */
  position: number;
}

/** The slots offered when a school has defined none yet (editable from the séance form). */
export const DEFAULT_SEANCE_SLOTS: SeanceSlotDto[] = [
  { label: 'Séance 1', dayGroup: 'weekdays', startTime: '08:30', endTime: '10:00' },
  { label: 'Séance 2', dayGroup: 'weekdays', startTime: '10:15', endTime: '11:45' },
  { label: 'Séance 3', dayGroup: 'weekdays', startTime: '12:45', endTime: '14:15' },
  { label: 'Séance 4', dayGroup: 'weekdays', startTime: '14:30', endTime: '16:00' },
  { label: 'Séance 5', dayGroup: 'weekdays', startTime: '19:00', endTime: '21:30' },
  { label: 'Séance 1', dayGroup: 'saturday', startTime: '09:00', endTime: '11:00' },
  { label: 'Séance 2', dayGroup: 'saturday', startTime: '11:15', endTime: '13:15' },
  { label: 'Séance 3', dayGroup: 'saturday', startTime: '14:00', endTime: '16:00' },
];

// --------------------------------------------------------------- responses ---

/** A séance template, with matière/professeur/classe/salle names resolved over the bus. */
export interface SeanceResponse {
  id: string;
  /** The course id, or null for a personalised subject. */
  matiereId: string | null;
  /** The personalised subject typed by the school, when there is no course. */
  matiereLabel: string | null;
  /** Display name: the personalised label, else the resolved course name. */
  matiereName: string | null;
  professeurId: string | null;
  professeurName: string | null;
  classeId: string;
  classeName: string | null;
  academicYearId: string;
  salleId: string | null;
  /** The room's name — or {@link ONLINE_SEANCE_LABEL} for an online séance, so every display shows it. */
  salleName: string | null;
  /** Runs online (Teams) rather than in a room. */
  online: boolean;
  /** 1 = Monday … 7 = Sunday. */
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity: (typeof WEEK_PARITIES)[number];
  validFrom: string | null;
  validTo: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One clashing séance, and why it clashes. */
export interface SeanceConflict {
  kind: SeanceConflictKind;
  seance: SeanceResponse;
}

/** One expansion of a séance template onto a real date. */
export interface SeanceOccurrence {
  seance: SeanceResponse;
  /** YYYY-MM-DD — the actual day this session runs. */
  date: string;
  /** True when this single date was cancelled; the séance itself is unchanged. */
  cancelled: boolean;
  cancelReason: string | null;
}

/** One column of the weekly grid. */
export interface WeekPlanningDay {
  date: string;
  /** 1 = Monday … 7 = Sunday. */
  dayOfWeek: number;
  /** Set when a holiday/break covers this date — occurrences are then empty. */
  holiday: { id: string; title: string; type: string } | null;
  occurrences: SeanceOccurrence[];
}

export interface WeekPlanningResponse {
  weekStart: string;
  weekEnd: string;
  /** ISO 8601 week number, and the parity that follows from it. */
  isoWeek: number;
  weekParity: 'even' | 'odd';
  days: WeekPlanningDay[];
}
