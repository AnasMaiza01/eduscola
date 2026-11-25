# Changelog

Entries follow the QA report « iTeam University – Rapport de test du workflow Stages » (2026-11-25),
one per workstream. Report IDs in brackets; deferrals and overridden items are in `DEFERRALS.md`.

## Unreleased — feature/internships-v2

### WS1 — Server-side invariants and status graph

- Dates: a request can no longer be submitted or created by the office for a period that started
  more than 30 days ago or ends after the next academic year; both bounds are school settings. The
  office may keep such dates with a written reason, recorded on the file. [L2, L22]
- No two live internships of the same student over the same days, drafts included — on submission,
  office creation and office date changes; same override. [L3, L7]
- An internship created by the office is submitted for validation like a student's request (no
  phase marked done without a decision), and a type is required. [L6]
- Duration: 4–6 months stays the PFE rule; other types fall back to their own band (default one
  day to six months, provisional). [L14, C5]
- Journal: opens from the start date once the request is approved, agreement pending or not; late
  entries for past days stay possible; the screen says « not open yet » instead of « closed ». [L4, T8]
- The company's authorization, the evaluation sheet and task validation wait for the internship to
  start; the company supervisor (and the academic supervisor when the school allows it) gets the
  task-validation button. [L5, L9, L10, C8]
- The company supervisor's e-mail can no longer be a student's (own, another record, or any
  Student account). [L11]
- Company supervisors act only on files whose company the office verified (new « Vérifier
  l'entreprise » action); on the others they keep read-only access, and every such read is logged.
  Migration 0023 / `20261125120000_internship_company_verification` (reversible). [L12]
- New statuses « À corriger » (sent back for changes) and « Retiré » (withdrawn by the student);
  the office gets a fourth action « Rejeter la demande » (reason required); only the office cancels. [L15, L16, L17]
- Accounts without a student record no longer see Stages; their declaration error is translated;
  `scripts/stages-data-report.mjs` (read-only) lists such accounts and the type-less files. [L1, T1]
- Company supervisor first and last name are entered once and kept apart. [T3]
