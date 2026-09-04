# Identity resolution — status and what needs a human

**Date:** 2026-09-04 · **Tenant analysed:** `iteam_university` · **Delivered by:** PROMPT 05
**Status:** foundation built and backfilled (PROMPT 05); duplicate enrolments merged and uniqueness
enforced (PROMPT 05b). **Issue 2 remains open.**

## What was built

`students__student` holds one row per student **per year**, so a returning student is entered again.
`students__person` is the identity those rows belong to — the link that makes a per-person, multi-year
history possible, and the prerequisite for `students__enrollment` being anything more than a mirror.

All of it is **additive and reversible**: `person_id` is nullable on both tables, nothing reads it yet,
and the migrations' `down` clears the links and drops the table.

## Backfill result (measured against production data)

| | Brief predicted | **Actual** |
|---|---|---|
| People from CIN | 1,357 | **1,353** |
| Singleton people | 678 | **111** |
| **Total people** | 2,035 | **1,464** |
| Live students | 2,035 | 2,035 |

The brief's figures came from reading "1,357 distinct CINs" as "1,357 students have a CIN". In fact
**1,932** students carry a CIN (1,357 distinct values) and only **103** lack one. So the correct
outcome is 2,035 student rows collapsing to **1,464 people** — meaning **571 rows are a repeat
enrolment of someone already known**. That linkage is the entire point of the exercise, and it now
exists.

The 111 singletons are 103 students with no CIN, plus 8 rows from the 4 ambiguous CINs below.

## ✅ Issue 1 — RESOLVED (PROMPT 05b): 59 people appeared twice in the same year

59 CIN+year pairs have two student rows each, and in **all 59 the name is identical** — these are
duplicate records of one person in one year, not two people.

**Resolved by migrations `0014` + `0015`.** The decision taken was *keep the most recent, soft-delete
the rest*, with a deterministic tiebreak (`created_at DESC, id DESC` — every row in a pair shares an
`updated_at` from the same backfill, so ordering on that alone would pick arbitrarily and a re-run
could pick differently). `UNIQUE (person_id, academic_year_id) WHERE deleted_at IS NULL` is now in
place, so `students__enrollment` is genuinely one row per person per year.

Fully reversible with no backup table — the losing rows are still present with `deleted_at` set, which
*is* the audit trail:

```sql
-- what was merged away
SELECT person_id, academic_year_id, id, student_id, program_id, cohort_id
  FROM t_iteam_university.students__enrollment
 WHERE deleted_at IS NOT NULL ORDER BY person_id, academic_year_id;
```

### ⚠️ What this did NOT fix

The duplicate **student rows** remain — both live, each with its own grades, attendance, payments and
documents. The school still holds two records for those 59 people that year; only the enrolment table
was made single-valued. Merging the student rows themselves is a larger job (every table keyed on
`student_id` must be re-pointed) and still needs the school's input on which record is correct.

### The regression this nearly caused

The dual-write conflicted on `(student_id, academic_year_id)`. After the merge, the losing row's
enrolment is soft-deleted and therefore outside that partial index — so editing that student would have
INSERTed a second enrolment for the person-year and **violated the new unique index, failing the
update**. **118 student rows in `iteam_university` were in exactly that position.**

Fixed by conflicting on the same key as the uniqueness rule, `(person_id, academic_year_id)`: editing
either duplicate row now updates the single enrolment, and `student_id` records whichever row wrote it
last. `e2e:students` §13 asserts both rows stay updatable.

```sql
-- the 59 cases
SELECT cin, academic_year_id, count(*), string_agg(id::text, ', ' ORDER BY id) AS student_ids
  FROM t_iteam_university.students__student
 WHERE deleted_at IS NULL AND cin IS NOT NULL AND cin <> ''
 GROUP BY cin, academic_year_id HAVING count(*) > 1
 ORDER BY cin;
```

## 🔴 Issue 2 — 4 CINs are shared by rows with different names

A national id carried by two differently-named students is either a mistyped id or two people. The
backfill **refuses to merge these**: each row got its own identity, flagged `needs_review = true`.

Merging them automatically would fuse two students' records under one person — and because grades,
attendance, payments and documents all key on `student_id`, that is a privacy failure as much as a data
one. Eight rows are affected.

```sql
-- the 4 cases, and who they are
SELECT p.id, p.cin, p.name, p.first_student_id
  FROM t_iteam_university.students__person p
 WHERE p.needs_review ORDER BY p.cin;
```

**Needs a decision:** is the CIN a typo (fix it, then re-run the link), or are these genuinely two
people (leave as is and clear the flag)?

## Matching rule, and why it is narrow

Identity is matched on **CIN only**. It deliberately does not fall back to:

- **Email** — this tenant issues a new address every year: **0** emails are shared across years, so it
  can never link a returning student, and reusing one would be a false match.
- **Name** — repeats across unrelated students; merging on it would fuse different people.

A student with no CIN therefore gets their own identity. Two people who both lack a CIN are **never**
assumed to be the same. The consequence is under-merging, which is recoverable; over-merging is not.

## Deviations from the brief

| Brief | Delivered | Why |
|---|---|---|
| table `people` | **`students__person`** | Every tenant table is `<plugin>__<table>`; a bare name sits outside the namespace the runtime provisioner and boundaries model rely on |
| `CONSTRAINT … UNIQUE (cin) WHERE deleted_at IS NULL` | partial unique **index** | Postgres has no partial UNIQUE constraint; the brief also declared `cin TEXT UNIQUE` alongside, which would contradict it |
| `@@unique([...], where: {...})` in Prisma | partial index in SQL only | Prisma cannot express partial indexes (third occurrence of this in the series) |
| Merge every shared CIN | merge only unambiguous CINs | 4 CINs carry conflicting names — see Issue 2 |
| `UNIQUE (person_id, academic_year_id)` in PROMPT 05 | deferred to **PROMPT 05b**, after the merge | 59 rows would have collided — see Issue 1 |
| Backup table `students__enrollment__backup_duplicates_…` | none | It would be created in all 7 tenants, match no Prisma model, and show as permanent drift. Soft-deleted rows are the audit trail |
| Merge only (dual-write untouched) | dual-write **re-keyed** to `(person_id, academic_year_id)` | Otherwise 118 student rows become un-updatable — see "The regression this nearly caused" |
| `DROP CONSTRAINT students__enrollment_student_year_active_key` | left in place | It is an index, not a constraint, so `DROP CONSTRAINT` is a no-op; and it is still the working uniqueness rule |
| Direct `psql` into `t_iteam_university` | plugin manifest migrations `0012`/`0013` + Prisma twin | Reaches all 7 tenants and every future one |

## Verification

`e2e:students` covers it end to end, including the case this was built for: the same CIN in two
different years, with different emails, resolving to **one person with two enrolments** — while
remaining two distinct student rows. Plus: students without a CIN are never fused, and the enrolment
mirror carries `person_id`.

`build` ✅ · `boundaries` ✅ · `prisma validate` ✅ · applied to all 9 dev schemas.

## Next

Not production, not committed.

Issue 1 is resolved, so "this person's enrolment this year" is now a single, well-defined row and
PROMPT 06 is unblocked on that count. **Issue 2 (4 ambiguous CINs) remains open**, but it does not
block readers — those rows simply hold separate identities until someone rules on them.

The larger open item is that the duplicate **student rows** behind Issue 1 were not merged. Readers
moving onto enrolment will see one row per person-year, but student-keyed data (grades, payments,
documents) is still split across two records for those 59 people.
