# Soft-Delete Consistency Checklist

**Established:** 2026-09-04 (PROMPT 02, Blocker 3) · **Source:** `docs/db-audit/01-prisma-audit.md` §B.3

## Why this file exists

This platform has **no ORM**. Data access is 544 raw-SQL call sites, so there is no middleware that
can apply `deleted_at IS NULL` globally — **every filter is hand-written, and any one of them can be
forgotten.** 24 of the 80 tables in a tenant schema carry `deleted_at`; 144 query sites reference it.

The seven tables below carry the column but **no query anywhere filters on it**. In each case
`deleted_at` appears only in the migration DDL that created it, so "deleting" a row there hides it
from nothing.

## The 7 current gaps

| Table | Owning plugin | Evidence | Note |
|---|---|---|---|
| `admissions__applicant` | `plugins/admissions` | `deleted_at` only at index.ts:129/139 (ADD/DROP COLUMN) | |
| `documents__document_request` | `plugins/documents` | only at index.ts:208/212 | |
| `documents__document_type` | `plugins/documents` | only at index.ts:208/212 | |
| `teacher_sessions__attendance` | `plugins/teacher-sessions` | only at index.ts:151/154 | |
| `scheduling__equipment` | `plugins/scheduling` | plugin filters elsewhere, not this table | |
| `modules__module_group` | `plugins/modules` | superseded table (see audit §B.5) | retire instead of fixing |
| `teachers__teacher` | `plugins/teachers` | column never written **and** never read | **delete is HARD** — see below |

> **Correction to an earlier draft of this list:** it named `documents__student_document`, which does
> not exist in this schema. The second documents-plugin gap is **`documents__document_type`**.

### `teachers__teacher` is the special case

It has `deleted_at`, but `plugins/teachers` performs a **hard** `DELETE … RETURNING id`. Because
cross-plugin references carry no foreign key, deleting a teacher leaves dangling `teacher_id` values
in `courses__course`, `grades__grade`, `classes__class`, `planning__seance`, `teacher_payments__*`
and others, which resolve to `null` names at read time.

Two consequences worth knowing before acting on this table:
- Soft-deleting a teacher row **will not hide them from the application**, because nothing filters it.
- Any plan that says "soft-delete the duplicate teacher" therefore does not work today. Fix the filter
  first, or hard-delete, or rename.

## Rules

1. Every new query against a table in the list above must include `deleted_at IS NULL`.
2. Every code review touching a soft-delete table checks the filter is present.
3. Writes must set `deleted_at = now()` rather than issuing `DELETE`, unless the table is deliberately
   hard-delete (currently only `teachers__teacher`, and that is a bug, not a design).
4. When adding a `deleted_at` column, add the filter in the same change. A column without a filter is
   worse than no column: it implies a guarantee the code does not provide.

## Quarterly audit

Lists every soft-deletable table whose plugin never mentions `deleted_at` outside its DDL:

```bash
for t in $(sudo -u postgres psql -d eduscola2_prod -tAc \
  "select table_name from information_schema.columns
    where table_schema='t_iteam_university' and column_name='deleted_at' order by table_name"); do
  ns=${t%%__*}
  d="plugins/$ns"; [ -d "$d" ] || d="plugins/${ns//_/-}"
  [ -d "$d" ] || continue
  # mentions outside ADD/DROP COLUMN DDL
  n=$(grep -h "deleted_at" "$d"/src/*.ts 2>/dev/null | grep -vcE "ADD COLUMN|DROP COLUMN")
  [ "$n" = "0" ] && echo "GAP: $t"
done
```

## Backlog item

- **Task:** add `WHERE deleted_at IS NULL` to every read on the 6 fixable tables; decide hard vs soft
  delete for `teachers__teacher`; retire `modules__module_group`.
- **Estimate:** 3–5 h (find, fix, extend the relevant `e2e:*` suites).
- **Blocks:** any work that splits or archives student/teacher data, because counts are currently
  unreliable on these tables.
