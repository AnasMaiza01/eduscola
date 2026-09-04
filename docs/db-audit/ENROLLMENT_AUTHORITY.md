# Enrolment authority — decision

**Date:** 2026-09-04 · **Context:** PROMPT 03 created `students__enrollment`; PROMPT 04 backfilled it
and added dual-write. **Status:** decision deferred, with a prerequisite — see below.

## The question

Two models claim to represent "a student's enrolment":

| Model | Operation | What it returns |
|---|---|---|
| Chain of `students__student` rows linked by `previous_student_id` | `getEnrollments` | the student ROWS produced by re-enrolment |
| `students__enrollment` table, one row per (student row, academic year) | `listEnrollments` | the per-year academic state |

The brief recommended **Option B — make `students__enrollment` canonical**. The data says that is
**not yet achievable**, and adopting it now would encode a false assumption.

## Why Option B cannot be adopted yet

`students__enrollment.student_id` references a **student row**, not a person. That only yields a
per-person history if a person keeps one student row across years. In `iteam_university` they do not:

| Measure | Value |
|---|---|
| Live students | 2,035 |
| Distinct academic years | 2 (`6` and `7`) |
| Distinct people by CIN | 1,357 |
| **People appearing in more than one year as separate rows** | **516** |
| Of those, linked by `previous_student_id` | **1** |
| Students sharing an email across years | 0 (each row has its own address) |

So 516 returning students exist as ~1,032 unrelated rows. The backfill produced **2,034 enrolments
across 2,034 distinct `student_id`s — a strict one-to-one mirror of `students__student`.**

That mirror is not wrong, but it is not *history*: it answers exactly the questions the student table
already answered. Declaring it authoritative and migrating readers onto it (PROMPT 05) would move the
readers without moving the truth, while adding a second write path that can drift.

**`previous_student_id` cannot rescue this either** — it is populated on 1 of 2,035 rows. The
re-enrolment feature works, but the bulk of this tenant's data arrived through import, not through it.

## Decision

**Deferred. The prerequisite is identity resolution, not a schema choice.**

Until a person has one stable identity, neither model is authoritative — they are two encodings of the
same per-row state, and picking one is cosmetic.

Interim position, matching what is deployed:

- `students__student` remains authoritative for **both** identity and current per-year state.
- `students__enrollment` is a **synchronised projection** of that state — correct, tested, and safe to
  read, but carrying no information the student row lacks.
- `getEnrollments` (row chain) and `listEnrollments` (table) both remain, and the distinction is
  documented in the plugin and in the e2e suite. This is effectively **Option C**, adopted as a
  holding position rather than an end state.

## What would make Option B real

1. **Resolve identity.** Decide the natural key for a person. CIN covers 1,357 of 2,035 live students;
   the remainder need a rule (passport? name + date of birth? manual review?). This is a business
   decision with data-quality consequences and should not be inferred.
2. **De-duplicate.** Collapse each person's rows into one `students__student` row, re-pointing their
   enrolments — and everything else keyed on `student_id` (grades, attendance, payments, documents,
   parents) — at the survivor. This is the genuinely risky step and needs its own plan and rehearsal.
3. **Re-key enrolments** to the surviving identity. Only then does `students__enrollment` hold a
   per-person history, and only then is Option B a real choice.
4. **Then** migrate readers, and only afterwards consider retiring the per-year columns from
   `students__student`.

Steps 1–2 are a larger and riskier piece of work than everything in PROMPTs 03–04 combined. They are
the actual blocker for this direction.

## What is deployed today (dev only)

- `students__enrollment` — created per tenant by `plugins/students` migration `0010`.
- Backfill — migration `0011`, rows stamped `source = 'backfill_2026_09'`, fully reversible with
  `DELETE FROM students__enrollment WHERE source = 'backfill_2026_09'` (that is the migration's `down`).
- **Dual-write** — `syncEnrollmentFromStudent()` runs inside the same transaction as the student
  insert/update, so the two commit together or not at all. No feature flag: an atomic write has no
  half-open state to guard, and a flag would only reintroduce the divergence it was meant to prevent.
- Backfill and dual-write share one projection, so a backfilled row and a live-written row are
  identical by construction. `e2e:students` asserts zero divergence.

## Not done, deliberately

- **No dual-read helper.** It was marked optional, and today it would merge two identical sources. The
  brief's version also preferred enrolment via `||`, which falls through on legitimate `false`/`0`
  values — `isScholarship: false` would silently read the student's value instead.
- **No backup table inside the tenant schema.** It would be created in all 7 tenants, appear in no
  Prisma model, and show as permanent drift. The `source` stamp already makes the backfill reversible.
- **Nothing applied to production.**
