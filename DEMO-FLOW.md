# EduScola2 — Supervisor Demo Flow

A ~15-minute walkthrough showing the platform end-to-end across the four roles.
Have four accounts ready (one per role) in the demo tenant, or one Admin that can
open each portal. URLs assume `https://app.eduscola.com` (or the tenant subdomain).

> Tip: enrol the Admin in MFA before the demo so you can show the two-step login
> without fumbling. Keep the recovery codes handy.

---

## 0. Setup (2 min, before the supervisor arrives)
- Confirm `GET /health` returns `status: "ok"`.
- Sign in as Admin; verify the dashboard loads with real iTeam data (student /
  teacher / class counts on the cards).
- Have the language switcher visible (FR/EN) — a quick wow moment.

## 1. Admin (5 min) — "the control tower"
1. **Secure login** — sign in with email + password, then the **MFA** 6-digit code
   (shows two-factor is live). Mention httpOnly-cookie sessions + 15-min expiry.
2. **Dashboard** — KPIs, quick actions, plan usage, calendar.
3. **People & academics** — open Students and Teachers (real iTeam records);
   open a Program → its Modules/Courses. Show **Data Import** (CSV/XLSX) as the
   bulk-load path.
4. **Roles & access** — Roles page: show per-role **feature permissions** (e.g.
   Teacher limited to Students + Grades). This is the RBAC story.
5. **Subscription & branding** — tier + limits; upload a logo/favicon (white-label).
6. **Trust & safety** — Settings → MFA card, "Reset a user's password",
   "Resend verification"; Audit & Errors page; Feedback admin (the AI-Fixer inbox).
7. **AI + i18n** — flip the language to French (whole-page auto-translate), and
   open the AI Assistant (Enterprise) with an in-context question.

## 2. Teacher (3 min) — "daily teaching"
1. Sign in as a Teacher (or open the **Teacher Portal**).
2. **Grades** — pick a class, enter a couple of grades (CC / exam categories),
   save all at once.
3. **Attendance** — mark a session's attendance.
4. **Teacher Sessions** — start/stop a session clock → feeds actual hours &
   teacher payments.

## 3. Student (2 min) — "the learner view"
1. Open the **Student Portal**.
2. **Grades & transcript** — show the running average and the transcript/relevé.
3. **Documents** — request a document (e.g. certificate) → shows the
   requested → ready → delivered workflow; download a PDF (attestation/transcript).

## 4. Parent (2 min) — "family visibility"
1. Open the **Parent Portal**.
2. Show the linked child's **grades + attendance** (read-only).
3. **Messages** — open the internal mailbox; show an unread notification on the bell.

## 5. Close (1 min) — "why it's enterprise-grade"
- Multi-tenant: every school is an isolated Postgres schema (`t_<code>`).
- Security: field encryption at rest, MFA, SSO (Google/Microsoft), rate limiting,
  audit trail — see `SECURITY-HARDENING.md`.
- Extensible: business features are plugins; the core never imports them.

---

## Fallback / talking points if something is down
- If a portal is empty, use the Admin views (Students/Grades) — same data.
- If SSO isn't configured yet, demo password + MFA login instead.
- If email isn't wired, verification/reset run in log-only mode (inspectable in logs).
