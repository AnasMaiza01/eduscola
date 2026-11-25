# Deferrals and overrides — QA report « Parcours Stages » (2026-11-25)

Every report item that is deferred, not fixed by code, or whose fix overrides an earlier decision.
Columns: item ID · reason · owner · follow-up.

| ID | Reason | Owner | Follow-up |
|---|---|---|---|
| L15 / L17 (override) | The office panel had exactly three actions (validate, report a problem, cancel — 92f670e, feedback #664). Decision Q1 supersedes it: a fourth action « Rejeter » is added; the office keeps « Annuler », the student « Retire ». | Product owner | None — recorded here and in the WS1 commit. |
| L14 / C5 | The non-PFE duration band defaults to 1 day–6 months: provisional, pending the legal duration of each type (initiation, perfectionnement, obligatoire, facultatif…). | Institution (iTeam) → product owner | Set each type's own min/max in Stages → Types once the values are known. |
| #499 (follow-up) | A type-less stage still follows `durationMonths` (4–6 months), as feedback #499 decided. Widening it was not decided (Q2: do not overturn #499 silently). | Product owner | Decide whether type-less legacy files should follow the non-PFE band. |
| L1 | Duplicate student accounts are NOT merged (decision Q6). Accounts without a record lose the Stages entry and get a translated error. | Product owner | Run `scripts/stages-data-report.mjs` on prod and decide the merges from its list. |
| L6 (data) | Existing type-less files on prod are left untouched (decision Q8). | Product owner | `scripts/stages-data-report.mjs` reports how many, per status. |
| L12 (data) | Existing files are not auto-verified: their company supervisors keep READ access only (logged) until the office clicks « Vérifier l'entreprise » on each file; approving a request does not verify. | Internship office | Verify the companies of the running files (the report script lists who still reads through the fallback). |
| C4 | Active academic year 2025/2026 instead of 2026/2027 is the platform academic year, outside the Stages settings (decision Q10). The date window reads the year containing today by its dates, so it is not misled by the flag. | Product owner (platform settings) | Switch the active year in Calendar → Academic years. |
| C1–C3, C5, C7, C8 | Configuration on prod, set in the UI by the product owner (decision Q10); not touched by code or scripts. | Product owner | — |
| L15 (mail) | A rejection reaches the student in-app (status notification) with the reason in the file history; no dedicated e-mail template exists for it, unlike cancellation. | Product owner | Add an `internship_rejected` mail template if wanted. |
| T19 | Test-tool flakiness (clicks and screenshots), not an application defect. | — | No action. |
| Demo seeder | `scripts/seed-demo-everything.mjs` was adapted to L2/L6 (type + recorded overrides) but not executed in this work. | Engineering | Run it in dry-run mode before the next demo seeding. |
