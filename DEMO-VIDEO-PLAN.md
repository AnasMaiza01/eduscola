# EduScola — Demo Video Production Plan

A shot-by-shot plan for recording a 7-minute sales demonstration, based on an audit of the
live implementation and the `showcase` demo tenant. Every screen named here exists today;
every data gap that would render a screen empty is marked.

Companion to `DEMO-FLOW.md`, which is a different thing: that one is a ~15-minute *live*
walkthrough to perform in front of a supervisor, this one is a *video production* plan.

> The data figures in section C were audited at the time of writing. Re-check them after
> seeding — `showcase` is a shared tenant and its contents move.

---

## AUDIT FINDINGS

### Two findings that change how you shoot

**1. Never film `iteam_university`.**
It is your richest tenant — 2 048 students, 240 teachers, 25 programmes, 421 modules, 1 940 grades, 49 timetable slots — and therefore the most tempting to record. It is **real customer data**. Filming named students' grades, attendance or payments for a marketing video is a data-protection incident. The repository already encodes this rule: `scripts/capture-screenshots.mjs` hard-refuses to run against any tenant except `showcase`, with a comment explaining exactly this. Apply the same rule to the camera.

**2. The `showcase` tenant is roughly half-seeded.**
It is the correct stage — enterprise tier, logo already uploaded, all five role logins created, reachable at `https://showcase.eduscola.net` (verified: HTTP 200, valid TLS, public branding endpoint returns "Showcase Academy" + logo). But six modules hold zero rows, and they include two of the most persuasive screens in the product.

### Data that already exists in `showcase`

| Data | Rows | Used by |
|---|---:|---|
| Students | 120 | Scenes 3, 4 |
| Class enrolments | 120 | Scenes 4, 7 |
| Teachers | 15 | Scenes 3, 4 |
| Classes | 8 | Scenes 6, 7, 8 |
| Programmes | 4 | Scene 5 |
| Courses | 6 | Scene 5 |
| Grades | 243 | Scenes 7, 8 |
| Attendance records | 398 | Scene 7 |
| Attendance sessions | 57 | Scene 7 |
| Calendar events | 8 | Scene 3 |
| Rooms | 4 | Scene 6 |
| Exams | 3 | Scene 3 (upcoming events) |
| Parents | 1 | Scene 10 — **must be linked to a real child** |

### Data that is missing and must be seeded

| Data | Rows | Blocks | Priority |
|---|---:|---|---|
| **Academic years** | 0 | Scenes 5 and 6 — the timetable class palette filters by academic year by default, so with no year defined the palette is empty too | **1st** |
| **Timetable slots** | 0 | Scene 6 entirely | **2nd** |
| **Payments** | 0 | Scene 9, and the dashboard/analytics payment figures | **3rd** |
| **Fee templates** | 0 | Scene 9 (Frais de scolarité tab) | 3rd |
| **Modules** | 0 | Scene 5 — the drill-down stops at programme level | 4th |
| **Expenses** | 0 | Scene 9 (Dépenses tab looks empty when you pan) | 5th |

Also zero, but **not needed** for this script: applicants, internships, ISO requirements, competencies, messages, document types, transcripts, deliberations (the deliberation is *computed* from grades on camera — the empty table is correct before you press the button), exam seating, materials.

> Note: the screenshot script does attempt to seed payments, but they never landed — almost certainly rate-limited during its original run. That is the most likely explanation for the 0.

### Features that SHOULD be demonstrated

| Feature | What it proves | Status |
|---|---|---|
| Per-tenant branded sign-in (`showcase.eduscola.net`) | Multi-tenancy is visible, not claimed | Ready |
| Role-aware navigation (16-module × 5-role label matrix) | One system, four audiences — "Grades" / "My Classes' Grades" / "My Grades" / "My Children's Grades" | Ready |
| Row-level identity scoping | A teacher physically cannot open another class's roster — enforced server-side, fail-closed | Ready |
| Scolarité hub (6 KPI cards, 8 tabs) | Centralised student lifecycle | Ready |
| One-click official PDFs | Attestation d'inscription, carte d'étudiant, convocation d'examen | Ready |
| Timetable drag-and-drop + conflict refusal + 10-deep undo | The single strongest screen | **Needs seeding** |
| Attendance + grade categories (CC / examen / rattrapage / projet) | Weekly reality for teachers | Ready |
| Jury deliberation → PV | The heaviest manual task of the year, in seconds | Ready |
| Finance hub (9 tabs) | Money and scolarité in one system | **Needs seeding** |
| Analytics (payments, enrolment, grade distribution, attendance) | Executive steering | Ready |
| Roles view/write permission matrix | The admin controls access without calling support | Ready |
| Theme + branding live re-colour | White-label, no rebuild | Ready |
| CSV/XLSX import with column mapping | Answers "how do we get our data in?" | Ready |

### Features that must NOT appear on camera

| Screen | Why |
|---|---|
| **Alumni & employability** | The only module flagged `status: 'roadmap'` in the product catalogue. No implementation exists. Do not imply otherwise. |
| **E-Learning (Moodle)** | `MOODLE_URL` / `MOODLE_WS_TOKEN` are unset — the page renders "not configured". It is also a deep link, not SSO; the code says so explicitly. |
| **Users → Microsoft Teams status** | `TEAMS_*` unset, so every badge reads "Not configured". |
| **Feedback / "Report a problem"** | Your internal bug-report channel wired to an automated fixer. Never show a prospect where bugs get filed. |
| **Audit & Errors** | Technical log output. Say "every action is logged" over Administration instead. |
| **Super Admin backoffice** (`admin.eduscola.net`) | It is the *vendor's* console and lists every client tenant by name. Only for a group/reseller pitch, and filter first. |
| **Subscription / plan requests** | Showing tier limits mid-demo invites a pricing objection before value is established. |
| **Any empty module** | An empty state reads as an unfinished product even when the feature is complete. |
| **`iteam_university`, any screen** | Real student data. |

### How the workflows connect — the demo narrative

The script follows **one institution through one term**, not a menu tour. Each scene hands the next its cause:

> A student is **enrolled** (scene 4) → into a class whose week is **timetabled** (scene 6) → where they are **marked present** (scene 7) → and **graded** (scene 7) → those grades are **deliberated** into a decision and a PV (scene 8) → their tuition is **collected** against the same record (scene 9) → and that one record is what the **teacher, the student and the parent** each see, differently (scene 10) → and all of it aggregates into what the **director** steers by (scene 11).

That continuity is the actual differentiator, and a feature tour cannot demonstrate it. It is also why scene order matters more than scene content.

---

## A. RECOMMENDED VIDEO STRUCTURE

| In | Scene | Role | Page | Length | Cut |
|---|---|---|---|---:|---|
| 0:00 | 1 · The problem | — | `www.eduscola.net` | 0:30 | Core |
| 0:30 | 2 · Your own front door | Admin | `showcase.eduscola.net/login` | 0:30 | Core |
| 1:00 | 3 · The morning dashboard | Admin | `/dashboard` | 0:40 | Core |
| 1:40 | 4 · Scolarité — the student file | Admin | `/dashboard/scolarite` | 0:55 | Core |
| 2:35 | 5 · The curriculum | Admin | `/dashboard/academics` | 0:35 | Optional |
| 3:10 | 6 · Building the timetable | Admin | `/dashboard/planning` | 0:45 | Core |
| 3:55 | 7 · Attendance & grades | Admin | `/dashboard/attendance`, `/grades` | 0:40 | Core |
| 4:35 | 8 · The jury | Admin | `/dashboard/deliberation` | 0:35 | Core |
| 5:10 | 9 · Finance in one place | Admin | `/dashboard/finances` | 0:35 | Optional |
| 5:45 | 10 · The same day, four people | Teacher → Student → Parent → Admin | multiple | 0:45 | Core |
| 6:30 | 11 · Steering + close | Admin | `/dashboard/analytics`, `/settings`, `/import` | 0:45 | Core |

**Full cut ≈ 7:15. Core cut ≈ 5:35** (drop scenes 5 and 9).

---

## B. DETAILED SCENE-BY-SCENE SCRIPT

Narration is written in French — it matches the interface default, several navigation labels are natively French, and it matches the market.

---

### SCENE 1 — The problem

**Duration:** 0:30 (0:00 – 0:30)
**Role:** None — public, signed out
**Starting page:** `https://www.eduscola.net`

**Actions:**
1. One slow, continuous scroll through the hero and the first section. No clicks.
2. At 0:12, cut away to three static stills you prepare yourself (added in the edit, not recorded): a spreadsheet of grades, a paper attendance sheet, a stack of paper files. 3 seconds each.
3. Return to the site at 0:24 and hold.

**What should be visible:** The public marketing site, calm motion, no cursor activity. Then the three "before" stills.

**What I should say:**
> « Dans la plupart des établissements, la scolarité vit dans un tableur, les notes dans un autre, les paiements dans un troisième. Chaque rentrée, les mêmes données sont ressaisies quatre fois. Et personne ne peut répondre simplement à la question : où en est cet étudiant ? »

**Text overlay:** `EduScola` → `La gestion de votre établissement, en un seul système`

**Transition:** Hard cut to black, hold 4 frames, then scene 2. The silence sets up the sign-in.

**Required demo data:** None.

**Potential recording problems:** The public site is machine-translated at runtime for some locales — set the site language before rolling and do not switch it on camera. Avoid scrolling so far that you reach a section with a `NotYetAvailable` block (Partenaires references are deliberately empty).

---

### SCENE 2 — Your own front door

**Duration:** 0:30 (0:30 – 1:00)
**Role:** Admin — `admin@showcase-edu.com`
**Starting page:** Empty tab, address bar focused

**Actions:**
1. Type `showcase.eduscola.net` deliberately in the address bar — the URL *is* the message.
2. Let the branded sign-in page render fully. Hold 2 seconds.
3. Type the email, type the password, sign in.

**What should be visible:** The address bar completing; Showcase Academy's logo; the tenant's colours; the favicon in the browser tab.

**What I should say:**
> « Chaque établissement a sa propre adresse, son logo, ses couleurs. Vos enseignants et vos étudiants n'arrivent pas sur un portail générique : ils arrivent chez vous. Et vos données ne sont jamais mélangées à celles d'un autre établissement — chacun a sa propre base. »

**Text overlay:** `Votre domaine` → `Votre identité visuelle` → `Données isolées par établissement`

**Transition:** None. Let the dashboard load naturally on screen — the load is fast and showing it builds credibility.

**Required demo data:** Already present. `showcase` has a logo and the default indigo/cyan palette; the public branding endpoint serves it correctly.

**Potential recording problems:**
- Do **not** let a password manager autofill. Type it, then blur the field.
- Keep the address bar visible (do not use full-screen kiosk mode) — the subdomain is the whole point of this scene.

---

### SCENE 3 — The morning dashboard

**Duration:** 0:40 (1:00 – 1:40)
**Role:** Admin
**Starting page:** `/dashboard`

**Actions:**
1. Let the page settle. Hover slowly across the stat tiles — they lift on hover, which reads well on video.
2. Hover a calendar day that carries an event.
3. Expand the sidebar groups so the module structure is visible for one beat.
4. Do **not** click through to anything yet.

**What should be visible:** The greeting header; the row of stat tiles; the month calendar; the upcoming-events list (colour-dotted by kind: event / exam / announcement); the usage bars (Students / Teachers / Classes); the quick-action grid; and the sidebar groups — **Académique, Planning, Finances, Insights, Administration**.

**What I should say:**
> « Voici la vue du directeur au matin. Effectifs, enseignants, classes, encaissements du jour — les chiffres viennent directement des modules, il n'y a rien à consolider. À gauche, tout l'établissement : l'académique, le planning, les finances, le pilotage, l'administration. Un seul système, une seule connexion. »

**Text overlay:** `Chiffres consolidés en temps réel` → `16 modules`

**Transition:** Click "Scolarité" in the sidebar **on camera**. A navigation click is a better transition than a cut.

**Required demo data:** Present (120 students, 15 teachers, 8 classes, 8 calendar events, 3 exams). The payments tile will read 0 until you seed payments — either seed them or keep that tile out of the zoom.

**Potential recording problems:** This is the first dashboard page load in French, so it is the most likely place to catch an un-warmed translation swap. Pre-warm it.

---

### SCENE 4 — Scolarité, the student file

**Duration:** 0:55 (1:40 – 2:35)
**Role:** Admin
**Starting page:** `/dashboard/scolarite`

**Actions:**
1. Land on the **Tableau de bord** tab. Hover the "Pre-enrolled" KPI card so the pointer shows it is clickable. (0:15)
2. Click through to **Étudiants**. Type a surname in the search box; let the list filter live. (0:20)
3. Open one student record. Scroll the detail page once, top to bottom. (0:20)
4. Go to **Documents administratifs**, generate an **Attestation d'inscription** for that student. Let the PDF open in a new tab; hold on it 3 seconds. (0:20)
5. Close the PDF tab and return.

**What should be visible:** Six KPI cards (Total students, Pre-enrolled, Registered, Teachers, Classes, Pending requests); the eight tabs — **Tableau de bord, Étudiants, Pré-inscriptions, Réinscriptions, Enseignants, Parents, Documents administratifs, Demandes**; the complete student record; the generated PDF carrying the institution's letterhead.

**What I should say:**
> « La scolarité, c'est le cœur du métier. Pré-inscriptions, inscriptions, réinscriptions, dossiers, demandes — tout est ici. Je cherche un étudiant, j'ouvre son dossier complet… et j'édite son attestation d'inscription. Elle sort déjà à l'en-tête de l'établissement. Ce qui prenait un aller-retour au secrétariat prend cinq secondes. »

**Text overlay:** `Dossier étudiant complet` → `Attestations, cartes, convocations — générées` → `120 étudiants · 15 enseignants · 8 classes`

**Transition:** Sidebar click to "Academics". If cutting scene 5, click "Planning" instead.

**Required demo data:** Present. Available document kinds on this tab are: *Attestation d'inscription, Attestation de présence, Attestation de paiement, Carte d'étudiant, Convocation d'examen*.

**Potential recording problems:**
- **Use the enrolment attestation, not the payment attestation** — the latter will be blank until payments are seeded.
- Pick your search surname in advance and confirm the record is complete; a half-empty student file undercuts the narration.

---

### SCENE 5 — The curriculum *(Optional)*

**Duration:** 0:35 (2:35 – 3:10)
**Role:** Admin
**Starting page:** `/dashboard/academics`

**Actions:**
1. Open one programme.
2. Walk down one full branch — **Filière → semestre → unité d'enseignement → module → cours** — one click per level, pausing half a second at each so the breadcrumb builds visibly.
3. Do not create anything. This scene is about structure, not CRUD.

**What should be visible:** The breadcrumb, in frame throughout — it is the visual proof of the hierarchy.

**What I should say:**
> « Un programme n'est pas une liste de matières. C'est une filière, des semestres, des unités d'enseignement, des modules, des cours — avec les coefficients et la formule de calcul de la moyenne. EduScola le modélise tel quel, y compris une formule différente par classe si votre règlement l'exige. »

**Text overlay:** `Filière → UE → Module → Cours` → `Coefficients & formule de moyenne`

**Transition:** Cut to the Planning page already loaded, to avoid filming an empty intermediate state.

**Required demo data:** **BLOCKED.** `showcase` has **0 modules and 0 academic years**, so the drill-down stops at the programme level. Seed at least one programme with 2 semesters × 2 UE × 3 modules, or cut the scene.

**Potential recording problems:** The per-class grading-formula override is real and worth mentioning verbally, but do not go looking for it on camera unless you have rehearsed where it lives.

---

### SCENE 6 — Building the timetable

**Duration:** 0:45 (3:10 – 3:55)
**Role:** Admin
**Starting page:** `/dashboard/planning`, tab **Emplois du temps**

**Actions:**
1. Show the populated week for one class — a full, believable timetable. (0:15)
2. Drag one session from Tuesday morning to Thursday afternoon. **Move slowly** — the drop zones shade as you pass over them. (0:10)
3. Drag a session onto a slot where the teacher or room is already busy. Let the conflict shading appear and the drop be refused. (0:10)
4. Press undo twice; watch the grid step back. (0:05)
5. Switch to the **Salles** tab for 2 seconds. (0:05)

**What should be visible:** The weekly grid with teachers and rooms on each slot; the class palette; the live drop-zone shading; the refusal; the undo stepping back.

**What I should say:**
> « L'emploi du temps se construit à la souris. Je déplace une séance… et si l'enseignant ou la salle est déjà pris, le système refuse, immédiatement. Pas de double réservation découverte le lundi matin. Et tout est annulable — dix niveaux en arrière. »

**Text overlay:** `Glisser-déposer` → `Conflit détecté — dépôt refusé` → `Annuler / Rétablir`

**Transition:** Sidebar click to Attendance.

**Required demo data:** **BLOCKED — highest-priority seeding job.**
- **0 timetable slots** and **0 academic years**.
- The class palette **filters by academic year by default**, so with no year defined the palette is empty as well as the grid.
- **You need:** one academic year (marked current), and roughly 20–25 slots across two classes with teachers and rooms assigned — including **one deliberate near-conflict** you can demonstrate.
- Budget ~1 hour. This is the strongest screen in the product; it is worth every minute.

**Potential recording problems:**
- The drag is the shot most likely to fail. **Rehearse until the conflict happens on the first attempt** — a fumbled drag ruins the take. Shoot 3 extra takes as safety.
- Enlarge the cursor for this scene specifically.
- There is deliberately **no force/override**: do not go looking for a way to accept the conflicting drop, because none exists by design.
- The client-side shading is advisory; the server re-checks. Don't narrate it as "purely client-side" — say the system refuses, which is accurate.

---

### SCENE 7 — Attendance & grades

**Duration:** 0:40 (3:55 – 4:35)
**Role:** Admin
**Starting page:** `/dashboard/attendance`, then `/dashboard/grades`

**Actions:**
1. Attendance: open an existing session, mark two students absent and one late, save. Watch the rate update. (0:20)
2. Grades: pick a class; show the grid of marks with their categories. (0:12)
3. Enter one mark and let it save. (0:08)

**What should be visible:** A populated attendance session; the rate recalculating; the grade grid; the grade-category selector — **contrôle continu, examen, rattrapage, projet**.

**What I should say:**
> « L'appel se fait en une minute, et le taux de présence se met à jour tout de suite. Côté notes, chaque évaluation a sa nature : contrôle continu, examen, rattrapage, projet. C'est ce qui permet, plus tard, de calculer les moyennes selon votre propre règlement — automatiquement. »

**Text overlay:** `Appel en 1 minute` → `CC · Examen · Rattrapage · Projet`

**Transition:** Direct cut to Deliberation, on the word « automatiquement ».

**Required demo data:** Present — 57 attendance sessions, 398 records, 243 grades.

**Potential recording problems:** Zoom 1.4× on the grade-category selector. Most competing products have a single flat "grade" field, and this is a concrete differentiator that will be missed at normal scale.

---

### SCENE 8 — The jury

**Duration:** 0:35 (4:35 – 5:10)
**Role:** **Admin only** — this page is Admin-gated in the router
**Starting page:** `/dashboard/deliberation`

**Actions:**
1. Select a class. (0:05)
2. Click **Calculer**; let the results table fill. (0:08)
3. Scroll the table — per-student averages, decisions, mentions. (0:07)
4. Click **Enregistrer le PV**. (0:05)
5. Open the generated **Procès-verbal** PDF; hold on it. (0:10)
6. Optional: show the **Dettes de modules** tab.

**What should be visible:** The class selector; the compute button; the results table; the PV PDF.

**What I should say:**
> « La délibération. Le jury choisit la classe, et le système applique la formule de la filière : moyennes par catégorie, rattrapage pris en compte quand il est meilleur, décision et mention pour chaque étudiant. Puis le procès-verbal est édité et archivé. Une journée de travail, faite pendant que la salle s'installe. »

**Text overlay:** `Moyennes calculées selon votre règlement` → `PV généré et archivé` → `Émargement · Rattrapage · Liste des lauréats`

**Transition:** Cut to Finances. If cutting scene 9, cut to the Teacher sign-in.

**Required demo data:** Present — the deliberation is *computed* from the 243 existing grades. `deliberations = 0` today is correct; you create one on camera.

**Potential recording problems:**
- Four printables exist — **procès-verbal, émargement, liste des lauréats, rattrapage**. Use the **PV** for the take.
- The **émargement sheet is driven by the exam seating plan and will refuse to print if no plan exists** (`exam_seating = 0` on showcase). Do not click it on camera.
- Time this scene honestly and put a stopwatch overlay on click-to-filled-table. It is the most quantifiable time-saving in the film.

---

### SCENE 9 — Finance in one place *(Optional)*

**Duration:** 0:35 (5:10 – 5:45)
**Role:** Admin
**Starting page:** `/dashboard/finances`

**Actions:**
1. Pan across the tab bar once — **nine tabs is the argument**. (0:08)
2. Open **Paiements**; record one payment against a student; generate its receipt. (0:15)
3. Open **Échéanciers** to show an instalment plan. (0:06)
4. Finish on **Rapports financiers**. (0:06)

**What should be visible:** The full tab bar — *Frais de scolarité, Paiements, Échéanciers, Factures & Reçus, Bourses, Horaire enseignants, Dépenses, Caisse, Rapports financiers* — then the receipt PDF.

**What I should say:**
> « Toute la partie financière est dans le même système que la scolarité : frais par filière et par niveau, encaissements, échéanciers, reçus, bourses, dépenses, caisse — et les rapports. L'étudiant qui paie ici est le même que celui qui est inscrit là. Il n'y a plus de rapprochement à faire. »

**Text overlay:** `Frais · Encaissements · Échéanciers · Caisse` → `Reçu émis automatiquement`

**Transition:** Fade through white — you are about to change identity, and the audience needs the beat.

**Required demo data:** **BLOCKED.** 0 payments, 0 fee templates, 0 expenses. Seed 2 fee templates, ~25 payments spread over three months (so the analytics chart has shape), and 4–6 expenses so the Dépenses tab is not empty when you pan.

**Potential recording problems:** If you pan the tab bar and then open an empty tab, the pan works against you. Either seed all three, or skip the pan and open only Paiements.

---

### SCENE 10 — The same day, four people

**Duration:** 0:45 (5:45 – 6:30)
**Role:** Teacher → Student → Parent → back to Admin
**Starting page:** Sign-out, then `showcase.eduscola.net/login` three times

**Actions:**
1. **Teacher** (`teacher@showcase-edu.com`): sign in, open **"Mes classes"**, then **"Notes de mes classes"**. Note the shorter sidebar. (0:12)
2. **Student** (`student@showcase-edu.com`): sign in, open **"Mes notes"**, then **"Mon emploi du temps"**. (0:12)
3. **Parent** (`parent@showcase-edu.com`): sign in, open **"Notes de mes enfants"**. (0:09)
4. **Admin**: sign back in, open `/dashboard/roles`. Show the view/write permission matrix; toggle one permission off and on again. (0:12)

**What should be visible:** Three visibly different sidebars on the same institution; the role-specific wording; then the permission matrix with its separate *consulter* and *modifier* columns.

**What I should say:**
> « Le même système, vu par quatre personnes différentes. L'enseignant ne voit que ses classes — techniquement, il ne peut pas ouvrir la liste d'une autre : c'est le serveur qui refuse, pas seulement l'écran. L'étudiant voit ses notes, son emploi du temps, ses paiements. Le parent voit ceux de ses enfants. Et c'est vous qui décidez, rôle par rôle, qui consulte et qui modifie. »

**Text overlay:** `Enseignant` → `Étudiant` → `Parent` → `Cloisonnement appliqué côté serveur` → `Permissions par rôle : consulter / modifier`

**Transition:** Cut back to the Admin session already on the Analytics page.

**Required demo data:**
- All four accounts exist.
- **Critical:** there is only **one parent record** in this tenant. Confirm `parent@showcase-edu.com` is linked to a student who actually has grades and attendance. Identity is resolved by matching the account's **email to the parent record**, so the email on the record must match the login **exactly**.

**Potential recording problems:**
- **The scoping claim is literally true** and worth making confidently: teacher/student/parent accounts are matched server-side to their own records and **fail closed** — a scoped account matching no record sees *nothing*, never the whole institution. But that is also the failure mode if the parent link is wrong: an empty screen at the exact moment the narration promises otherwise.
- Expect fewer sidebar items and fewer buttons for these roles. **That is the feature.** Do not go hunting for a missing menu item on camera.
- In the edit, place the three sidebars **side by side for two seconds**. That single frame is the most persuasive image in the film — shoot each sidebar held static for 5 seconds as safety footage.

---

### SCENE 11 — Steering the institution, and the close

**Duration:** 0:45 (6:30 – 7:15)
**Role:** Admin
**Starting page:** `/dashboard/analytics`, then `/dashboard/settings`, then `/dashboard/import`

**Actions:**
1. Let the analytics charts render; hover one data point so the tooltip appears. (0:10)
2. Open the AI assistant from the floating button (bottom-right) and ask one question in French. (0:08)
3. Settings → pick a different theme → watch the whole interface re-colour instantly. Change it back. (0:08)
4. Import → show the file picker and the detected column mapping. **Do not run an import.** (0:04)
5. Cut to the closing logo card. (0:15)

**What should be visible:** Six summary cards (Students, Teachers, Classes, Courses, Payments, Overdue) and four charts — payments over time, new students over time, grade distribution, attendance rate. Then the theme sweep across the entire screen. Then the import column mapping.

**What I should say:**
> « Et pour la direction : les tendances de l'établissement, à partir de ses propres données — encaissements, effectifs, distribution des notes, assiduité. Vos couleurs s'appliquent partout, instantanément. Et vos données actuelles, en Excel, s'importent directement. »
>
> « EduScola. Toute votre institution, dans un seul système. Demandez votre démonstration sur eduscola.net. »

**Text overlay:** `Pilotage sur vos données` → `Import Excel / CSV` → `eduscola.net` → `Une marque du Groupe Neivos`

**Transition:** Fade to the logo card, hold 4 seconds, fade out. Music resolves on the fade, not after it.

**Required demo data:** Analytics renders from existing data; the payments and finance panels will read 0 until seeded. Settings and Import need nothing.

**Potential recording problems:**
- **Verify the AI assistant before you rely on it.** The Claude key (`ANTHROPIC_API_KEY`) is not set in the production process config; it is picked up from the repository `.env`, which only fills gaps left by the process environment — so it *should* work. Click it once before the shoot and confirm you get a real answer rather than a "not configured" message. **Have a take without it.**
- The theme change is the money shot: **do not zoom**, show the whole screen so the sweep is visible.
- **Change the theme back** before you stop recording — it is a tenant-wide setting.

---

## C. DEMO DATA PREPARATION

**Use realistic demo data, not a clean database.** An empty ERP looks like an unfinished ERP, and every scene above depends on a populated screen.

### Which tenant

**`showcase` — "Showcase Academy"**, enterprise tier, logo uploaded, at `https://showcase.eduscola.net`. It exists precisely so fictional data can be shown publicly.

### Accounts (all already exist)

| Email | Role | Used in |
|---|---|---|
| `admin@showcase-edu.com` | Admin | Scenes 2–9, 10 (end), 11 |
| `teacher@showcase-edu.com` | Teacher | Scene 10 |
| `student@showcase-edu.com` | Student | Scene 10 |
| `parent@showcase-edu.com` | Parent | Scene 10 |
| `manager@showcase-edu.com` | Manager | Spare |

If you don't have the passwords, **set them from the Super Admin backoffice** rather than guessing. Use one password across all five, and keep it out of frame.

### Seeding job, in priority order

| # | Task | Time |
|---|---|---|
| 1 | **One academic year** (2025–2026, set current). Everything in Planning hangs off it. | 5 min |
| 2 | **20–25 timetable slots** across two classes, teachers + rooms assigned, plus one deliberate near-conflict | 45 min |
| 3 | **2 fee templates + ~25 payments** spread over three months | 30 min |
| 4 | **1 programme fully built out** — 2 semesters × 2 UE × 3 modules | 20 min |
| 5 | **4–6 expenses** | 10 min |
| 6 | **Link the parent account to a real child** who has grades | 5 min |

**Total ≈ 2 hours.**

### Two rules while seeding

**Pace your writes.** Bulk creation through the API trips the rate limiter — this has already bitten two scripts in this project, and is the most likely reason showcase's payments are missing today. Insert ~120 ms between writes and back off on a 429 rather than raising the limit. Seeding by hand through the UI will not hit it.

**Names matter on camera.** A prospect will read your seed data frame by frame while deciding whether you are serious. Use plausible Tunisian and French names, realistic tuition amounts in the right currency, real module codes, and dates inside the current academic year. No "Test", "aaa", "Student 47" or lorem ipsum anywhere in frame.

---

## D. RECORDING SETUP

### Display & browser
- **1920 × 1080, 60 fps.** Deliver 1080p; 60 fps keeps the drag-and-drop smooth.
- **Browser zoom 110–125 %.** At 100 % the UI text is unreadable on a phone, where half your audience will watch.
- **Clean Chrome profile:** no extensions, no bookmarks bar, no other tabs, no profile avatar, downloads shelf hidden.
- **Keep the address bar visible** — the tenant subdomain is part of the pitch in scene 2. Do not use kiosk mode.
- **Light theme** throughout; dark mode only deliberately, in scene 11.
- OS on **Do Not Disturb**. Phone face down.

### Language
- **Record in French.** It is the interface default (`eduscola.lang` resolves to `fr` unless explicitly `en`), several nav labels are natively French, and it matches the market.
- **Pre-warm every page in French before recording.** Outside English, the dashboard runs an LLM-backed translation pass over the page content on first visit and caches it in localStorage. An un-warmed page will visibly swap words mid-shot.
- Walk the full scene list once in the browser you will record in, then **leave that browser open and do not clear its storage.**
- **Never switch language on camera.**

### Tools

| Job | Use | Why |
|---|---|---|
| Screen capture | **OBS Studio** (free), or ScreenFlow / Camtasia | OBS for clean 60 fps; the paid tools bundle editor + cursor effects |
| Cursor emphasis | Presentify (macOS) / Cursor Highlighter (Windows) | Essential for scene 6. A soft halo, not a giant yellow ring |
| Voice-over | Any cardioid USB mic in a soft-furnished room | Audio is judged harder than video. A duvet over the desk beats an expensive mic in a bare office |
| Editing | **DaVinci Resolve** (free) or Premiere Pro | You need multi-track audio, keyframed zooms, titles |
| Subtitles | Resolve auto-captions or Descript | Always hand-correct — product names and French accents get mangled |

### Voice-over workflow
1. Record the **narration first**, as one clean continuous read. Time it.
2. Cut it into eleven scene-length clips; lay them on the timeline.
3. **Then** record the screen, playing the narration in headphones so your clicks land on the right words.
4. Record **each scene as its own take**. Never attempt the whole demo in one pass — you will re-record scene 6 regardless.
5. Do a **silent second pass of every scene** as safety footage.

### Recording traps and how to avoid them

| Trap | How to avoid it |
|---|---|
| **Deploying on shooting day** | A deploy replaces content-hashed assets; a tab opened before it auto-reloads once, which mid-take looks exactly like a crash. **Freeze deployments** and reload every tab before rolling. |
| **Un-warmed translation cache** | Visit every page in French in the recording browser beforehand. |
| **Rate limiting during seeding** | Pace writes ~120 ms; back off on 429. Do not raise the limit. |
| **Empty screen mid-narration** | Verify every scene's page is populated the day before, in the same browser. |
| **Filming the wrong tenant** | Only `showcase.eduscola.net`. Never `iteam-university.eduscola.net`. |
| **Password manager autofill on camera** | Disable it in the recording profile. |
| **Notification toast** | Do Not Disturb, phone face down, door closed. |
| **Closing a modal** | Click the **backdrop** — it always works. Don't fumble for a close affordance on camera. |
| **A missing menu item in the Teacher/Student/Parent sessions** | Expected — the sidebar is shorter by design. Don't hunt for it live. |
| **The émargement PDF** | It refuses to print with no seating plan (`exam_seating = 0`). Don't click it. |
| **The AI assistant** | Test it before the shoot; have a take without it. |
| **Leaving the theme changed** | Change it back at the end of scene 11 — it is tenant-wide. |

---

## E. EDITING RECOMMENDATIONS

**Pacing**
- Cut every dead frame: page loads over 1 s, hesitation before a click, the wait while a PDF opens. Speed those to 200 % rather than cutting, so continuity holds.
- Target one visual change every **4–6 seconds**.
- Let the two proof moments **breathe**: the refused drop (scene 6) and the theme change (scene 11) each deserve a beat of silence.

**Motion**
- Slow keyframed push-ins (1.0 → 1.2×) over static pages. Never zoom and pan at once.
- Snap zooms to 1.4–1.5× for detail — the search field, the grade category, the PDF header — held ≥ 1.5 s before pulling back.
- Transitions: hard cuts within a session; a 12-frame white dip when identity changes (into scene 10) and at the close. Nothing else. No wipes, no 3D flips.

**Text on screen**
- Overlays are **3–5 words**. If it needs a sentence, the narration carries it.
- Bottom-left or top-right, never centred over the UI. Fade in 8 frames, hold 2.5 s, fade out.
- Use the product's own colours — indigo `#4F46E5`, cyan `#06B6D4` — so titles and interface read as one brand.
- One sans-serif, one weight. Two typefaces in a product demo is one too many.

**Sound**
- One calm instrumental bed, no vocals, no drop. Duck to −22 dB under narration, up to −14 dB in the gaps.
- Normalise the voice to ≈ −16 LUFS.
- **No click or whoosh effects** — they read as amateur in a B2B demo.
- Burn in French subtitles by default (most of this will be watched muted on a phone); export an English SRT alongside.

**Deliverables from one shoot**
- **7:15 full cut** — scheduled demos, `/ressources`, sales follow-up.
- **5:35 core cut** — drop scenes 5 and 9. Website hero, cold outreach.
- **1:00 teaser** — scenes 2, 6, 10 only, subtitled, vertical. LinkedIn.
- **Stills** — the theme change and the three-sidebar comparison both make strong slide material.

---

## F. FINAL CHRONOLOGICAL RECORDING CHECKLIST

### The day before

- [ ] Freeze deployments for the entire recording window.
- [ ] Seed: one academic year (current).
- [ ] Seed: 20–25 timetable slots across two classes, with one deliberate near-conflict.
- [ ] Seed: 2 fee templates + ~25 payments spread over three months.
- [ ] Seed: one programme fully built out (2 semesters × 2 UE × 3 modules).
- [ ] Seed: 4–6 expenses.
- [ ] Link `parent@showcase-edu.com` to a student who has grades and attendance — **email must match exactly**.
- [ ] Set and note the five passwords; confirm each account signs in.
- [ ] Confirm the AI assistant returns a real answer — or plan to cut that beat.
- [ ] Walk all eleven scenes end to end; confirm every screen is populated.
- [ ] Pre-warm the French translation cache by visiting every page in the recording browser.
- [ ] Choose and note the student surname you will search in scene 4, and the class you will use in scenes 6, 7, 8.
- [ ] Prepare the three cutaway stills for scene 1 and the closing logo card.
- [ ] Record the narration; cut it into eleven clips.

### Immediately before rolling

- [ ] Clean browser profile: no extensions, no bookmarks bar, single tab, autofill off.
- [ ] Zoom 110–125 %, light theme, address bar visible.
- [ ] Do Not Disturb on. Phone face down. Door closed.
- [ ] OBS at 1920 × 1080 / 60 fps. Cursor highlighter armed.
- [ ] Mic level checked on a 10-second test recording — **listen back** before trusting it.
- [ ] Reload every tab once so no stale-asset reload can fire mid-take.
- [ ] Sign in as `admin@showcase-edu.com`; leave the session open.

### Shot list, in order

- [ ] `0:00` **Scene 1** — slow scroll of `www.eduscola.net`. One take, no clicks.
- [ ] `0:30` **Scene 2** — type `showcase.eduscola.net`, let the branded login render, sign in as admin.
- [ ] `1:00` **Scene 3** — dashboard: hover stat tiles, hover a calendar event, expand sidebar groups.
- [ ] `1:40` **Scene 4a** — Scolarité overview, six KPI cards.
- [ ] `1:55` **Scene 4b** — Étudiants tab, search the surname, open the student file, scroll once.
- [ ] `2:15` **Scene 4c** — Documents administratifs → Attestation d'inscription → hold on the PDF.
- [ ] `2:35` **Scene 5** — Academics drill-down. *Skip if unseeded.*
- [ ] `3:10` **Scene 6a** — Planning: the populated week for one class.
- [ ] `3:25` **Scene 6b** — drag a session to a free slot. **Rehearse first.**
- [ ] `3:35` **Scene 6c** — drag onto a conflicting slot, let it be refused, undo twice.
- [ ] `3:50` **Scene 6d** — Salles tab, two seconds.
- [ ] `3:55` **Scene 7a** — Attendance: open a session, mark two absences + one late, save.
- [ ] `4:15` **Scene 7b** — Grades: show categories, enter one mark, save.
- [ ] `4:35` **Scene 8** — Deliberation: select class → Calculer → scroll → Enregistrer le PV → open the PV.
- [ ] `5:10` **Scene 9a** — Finances: pan the nine tabs. *Skip if unseeded.*
- [ ] `5:20` **Scene 9b** — record a payment, generate the receipt, open Échéanciers, end on Rapports.
- [ ] `5:45` **Scene 10a** — sign out; sign in as **teacher**; Mes classes → Notes de mes classes.
- [ ] `5:57` **Scene 10b** — sign in as **student**; Mes notes → Mon emploi du temps.
- [ ] `6:09` **Scene 10c** — sign in as **parent**; Notes de mes enfants.
- [ ] `6:18` **Scene 10d** — back as admin: Roles matrix, toggle one permission off and on.
- [ ] `6:30` **Scene 11a** — Analytics: let the four charts render, hover one point.
- [ ] `6:40` **Scene 11b** — AI assistant, one question. *Have a take without it.*
- [ ] `6:48` **Scene 11c** — Settings: change theme, hold, **change back**.
- [ ] `6:56` **Scene 11d** — Import: file picker + column mapping, four seconds, **no execution**.
- [ ] `7:00` **Scene 11e** — closing logo card, four seconds.

### Safety passes — do not skip

- [ ] A second **silent take of every scene** for the edit.
- [ ] **Three extra takes of the scene 6 drag** — the shot most likely to fail.
- [ ] The **three sidebars** from scene 10, each held static for 5 seconds, for the side-by-side frame.
- [ ] Extra footage of the **PV and attestation PDFs**, scrolled slowly, for cutaways.

### Before you call it finished

- [ ] Confirm the theme was reverted on the `showcase` tenant.
- [ ] Watch the cut back **on a phone**. If a number is unreadable there, re-shoot it zoomed.
- [ ] Confirm no frame contains `iteam_university`, the backoffice, the feedback widget, or a "not configured" badge.

---

## G. RECOMMENDED TOTAL DURATION

**7:00, with 7:30 as the ceiling.**

Below six minutes you cannot follow one student from enrolment through to deliberation — and that continuity is the argument the product actually wins on. Beyond seven and a half minutes, a prospect who has not yet spoken to you stops watching.

| Cut | Length | Contents | Where it goes |
|---|---:|---|---|
| Full | 7:15 | All eleven scenes | Scheduled demos, `/ressources`, follow-up email |
| Core | 5:35 | Without curriculum (5) and finance (9) | Website hero, cold outreach |
| Teaser | 1:00 | Branded login, timetable, four roles | LinkedIn, vertical, subtitled |

**If you can only shoot one thing this week, shoot scene 10.** One system seen through four pairs of eyes, with the permission matrix behind it, is the clearest sixty seconds of value in the product — and it needs no seeding at all beyond linking the parent account to a child.
