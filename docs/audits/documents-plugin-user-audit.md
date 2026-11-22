# Documents plugin — user-centred audit

- **Date:** 2026-11-21
- **Code audited:** branch `feature/stages-pfe` at `8a4d64b`
- **Method:** read-only. No code, configuration, migration or data was changed.
- **Evidence labels used below:**
  - **[S]** static analysis of the code, with file:line references.
  - **[F]** real user feedback from the in-app widget (`scripts/list-feedback.mjs`, prod stack).
  - **[D]** read-only aggregate counts from the **dev** database. These are not production figures (see §8).
  - **[T]** covered by the existing `e2e:documents` suite (read, not executed — see §8).
- Nothing in this report was confirmed by clicking through the UI or by running a test.

---

## 1. Executive summary and verdict

The Documents module is really three products sharing one name:

1. **A request ledger for administrative documents.** A student or parent asks for a document ("attestation de scolarité", "attestation de présence"…). Staff move the request through `requested → ready → delivered | rejected`.
2. **A PDF generator.** It renders certificates, receipts, transcripts and about 30 other kinds from live data. Each school can override the layout with its own `.docx`/`.pdf` template, or write one in the built-in editor.
3. **A per-student file store** (photo, CIN/passport, BAC certificate…). It lives on the staff student record, not in the Documents module.

**What works well:**
- Server-side authorization is solid: tier gate, then role permission, then row-level scoping. Tenant isolation is by schema.
- The status graph is enforced in the plugin, with row locks.
- When a school's template fails to render, the user gets an explicit error naming the file. It never silently falls back to the built-in layout.
- 120 backend e2e checks cover the API.

For a trained registrar who knows where things are, the core loop works: generate a certificate for a student and print it.

**What does not work for real users:**
- **The parent e-signature cannot be used.** The API exists, but no screen calls it, and the signature is never required before a document is issued.
- **The type a student requested is not necessarily the type rendered.** Rendering is keyed on the document *kind*, not on the requested type.
- **Nothing that is issued is kept.** Every download re-renders from today's data, with no number and no stored copy.
- **Deleting a document type destroys its whole request history.**
- **Nobody is notified** when a request is created, rejected or ready.
- **Staff pick students from an unfiltered `<select>`** — about 2,050 students on the main tenant.
- **One security issue needs fixing before anything else:** editor-template HTML is not sanitised on the server, and it is rendered by a headless Chromium running with `--no-sandbox`.

**Verdict: not ready for an institution to run on its own.**
- It is usable today as a **staff-operated generate-and-print tool**, with a trained administrator.
- **Student and parent self-service is not complete**, and the parent-signature promise is not delivered.
- The P0 security issue and the P1 workflow gaps (§5) should be closed before it is presented as a self-service document desk.

---

## 2. Architecture and supported functionality

### 2.1 Layers

| Layer | Where | Notes |
|---|---|---|
| Plugin | `plugins/documents/src/index.ts` (1,028 lines) | 4 tables, 28 RPC operations, 8 events, 11 migrations. Raw parameterised SQL, file bytes stored as `BYTEA`. |
| Contracts | `packages/contracts/src/document.ts`, `document-placeholders.ts` | zod schemas, status enum, PDF/template kinds, `{token}` placeholder grammar. |
| Gateway | `apps/gateway/src/documents/documents.controller.ts` (1,846 lines) | ~35 routes. PDF assembly (`renderPdf`, ~600 lines), template precedence, scope checks. |
| Gateway services | `pdf.service.ts` (pdfkit built-in layouts), `template-renderer.service.ts` (docxtemplater + LibreOffice + resident Chromium), `generated-document-template.service.ts` | |
| Portal | `apps/gateway/src/portal/portal.controllers.ts:474-496` | `GET /portal/parent/documents`, `POST /portal/parent/documents/:id/sign` |
| Web | `apps/web/src/pages/DocumentsPage.tsx` (1,671 lines); the `DocumentsTab` in `StudentDetailPage.tsx:1406-1610` | Route `/dashboard/documents` (`App.tsx:539`), feature-gated. |
| Mail | `apps/core/src/mail/mail.service.ts:284-311` | Only `documents.request.signed` sends a mail, to the signer. |

### 2.2 Data model (tenant schema `t_<tenant>`)

| Table | Purpose | Notable columns / constraints |
|---|---|---|
| `documents__document_type` | Catalogue of document types | `name UNIQUE`, `requires_signature`, `pdf_kind`, `category` (informational only), `is_active`, uploaded template (`template`, `template_data BYTEA`, `placeholders JSONB`), `editor_template JSONB`, `is_default_for_finance` (unique per `pdf_kind`), `deleted_at` (**added in 0004, never read or written**) |
| `documents__document_request` | Request ledger | `student_id TEXT` (cross-plugin reference, checked over the bus), `type_id → document_type ON DELETE CASCADE`, `status`, `notes`, `requires_signature` (copied from the type), `signed_by/at`, `archived_at`, `edited_document_*` (a staff-uploaded corrected PDF, ≤ 3 MB) |
| `documents__student_document` | Per-student file store | `category` (`photo, cin, bac_certificate, transcript, certificate, other`), `original_name`, `mime_type` (**client-supplied**), `data BYTEA` |
| `documents__generated_template` | One tenant-wide template per generated kind | `kind` primary key, must contain ≥ 1 placeholder |

Table placement for year schemas is declared in `contracts/src/table-placement.ts:55,112-114`. The request table is per-year; the other three are shared.

### 2.3 What is actually supported

| Capability | Status |
|---|---|
| Document-type catalogue (create/edit/deactivate/delete) | Yes — Admin only (`@Roles('Admin')`) |
| School's own template: `.docx` `{token}`, `.pdf` AcroForm, or in-app HTML editor | Yes — Admin only |
| Built-in PDF layouts for ~32 kinds (student, finance, class, deliberation, internship) | Yes |
| Request lifecycle `requested → ready → delivered`, `→ rejected` | Yes; transitions enforced in the plugin (`index.ts:121-126, 883-904`) |
| Staff upload of a corrected PDF per request | Yes — Admin/Manager |
| "Generate & send" through internal Messages | Yes — Admin/Manager, one student at a time |
| Archive / restore of requests | Yes — Admin |
| Parent e-signature (a record of who signed and when, not cryptographic) | **API only; no UI** (DOC-02) |
| Student self-request | Yes (`POST /documents/requests`, scoped to self) |
| Student download | Only while status is `ready` (DOC-10) |
| Per-student file store | Staff UI on the student record; no student/parent UI |
| Search, filters | Status chips only |
| Notifications | None, except a mail to the signer after signing |
| Versioning, expiry, retention, an issued-document register | None |
| Malware scan, content sniffing on student files | None (DOC-14) |

---

## 3. Roles and capability matrix

Default grants come from `DEFAULT_ROLE_PERMISSIONS` (`contracts/src/role.ts:77-171`). `documents` is an **Enterprise-tier** feature (`subscription.ts:91`). Each school can edit its roles, and the live `roles.permissions` rows were **not** read (§8).

| Capability | Admin | Manager | Teacher (default) | Student | Parent |
|---|:-:|:-:|:-:|:-:|:-:|
| Module visible in navigation | ✅ | ✅ | ❌ ¹ | ✅ "My Documents" | ✅ "My Children's Documents" |
| List requests | all | all | — | own | children's |
| Create a request | ⚠️ ² | ✅ any student | — | ✅ self | ✅ a child |
| Mark ready / delivered / reject | ✅ | ✅ | — | — | — |
| Upload a corrected PDF for a request | ✅ | ✅ | — | — | — |
| Generate & send through Messages | ✅ | ✅ | — | — | — |
| Archive / restore a request | ✅ | ❌ | — | — | — |
| Download the request PDF | via "PDF" (live render) | via "PDF" | — | ✅ only while `ready` | ⚠️ ³ |
| E-sign | — | — | — | — | ❌ in the UI (API ✅) |
| Manage types / templates / generated-PDF templates | ✅ | view only | — | download template files ⁴ | download template files ⁴ |
| Student file store: list / download | ✅ | ✅ | — ¹ | API ✅, no UI | API ✅ (children), no UI |
| Student file store: upload | ✅ | ✅ | — | API ✅, no UI | API ✅, no UI |
| Student file store: delete | ✅ | ❌ (button shown, then 403 — DOC-15) | — | — | — |

¹ The navigation defines a Teacher label (`moduleLabels.ts:188-192`, `ROLE_MODULES.Teacher` includes `documents`), but the default Teacher role holds no `documents` key, so the module is hidden. If a school *grants* it, `ScopeService.assertStudent` gives a teacher **class authority**: every roster student's requests and ID scans. Nothing in the roles UI explains that consequence (DOC-29).
² `mayRequest = user?.role !== 'Admin' && canWrite('documents')` (`DocumentsPage.tsx:520`). The Admin has no "New request" button; a Manager does (DOC-22).
³ The parent sees the same Requests table. Its download button requires `!mayManage && status === 'ready'`, so a parent with documents write gets the button on a `ready` row. The API allows it, but this was not verified at runtime.
⁴ `GET /documents/types/:id/template` needs only `documents` view (`documents.controller.ts:792-801`).

**Do the roles match real responsibilities?**
- **Registrar (Admin/Manager):** mostly yes, except that Managers cannot archive or delete files and the UI does not say so.
- **Students:** they can ask, but they cannot follow up properly: no notification, no reason when rejected, download lost after `delivered`, no way to cancel.
- **Parents:** cannot do the one thing the module advertises for them, which is signing.

---

## 4. User journeys

### J1 — A student requests an "Attestation de scolarité"
1. Opens **My Documents** → **New request**. The student field is pre-filled (one reachable student) ✅. Picks a type from all active types, including types with no PDF ("manual") and types that do not concern students.
2. Submits. The status is "Requested". **No notification reaches staff** (DOC-08).
3. Waits, with no notification of progress. Has to come back and check.
4. If rejected: a red "Rejected" chip with **no reason** (DOC-09). The only option is a new request.
5. If ready: the **PDF** button appears **only for generated kinds** (DOC-11). For a manual type, "Ready" means "come to the office", but nothing says so. This is exactly feedback **#590** [F]: "I see it like it's ready but I cannot download it".
6. Staff mark it **delivered** → **the download button disappears** (DOC-10).

Steps: 3 clicks to request. Following up depends on the student polling.

### J2 — A registrar processes the queue
1. Opens **Documents**. Lands on **Generated PDFs** (template configuration), not on the queue (DOC-18).
2. Switches to **Requests**. There is no search by student or type and no date filter; there are 4 status chips (DOC-18).
3. Clicks **PDF**. This renders the document **for the request's kind**, using the school's default template for that kind, **not necessarily the requested type's template** (DOC-04). Optionally downloads it, edits it in Word, and uploads a corrected PDF.
4. **Mark ready → Mark delivered**, even if a parent signature is "required" and missing (DOC-03).
5. Nothing is stored; a later "PDF" click re-renders from *current* data (DOC-05).

### J3 — A parent signs a document
The type is flagged "Requires parent e-signature". The parent opens **My Children's Documents** and sees "awaiting parent signature", **with no button to sign** (DOC-02). The signing endpoint (`POST /portal/parent/documents/:id/sign`) is exercised only by the e2e suite [T]. Dev data: 3 types require a signature, 0 requests were ever signed [D].

### J4 — An admin sets up the school's own attestation template
There are four places a template can come from, with a silent order of precedence (DOC-17):
`Generated PDFs` tab (per kind) **>** document-type editor template **>** document-type uploaded file **>** built-in layout. On top of that, the **Finances** page picks a "default" among types sharing a finance kind.
- The Types tab banner says an upload "changes generated PDFs". That is false whenever a Generated-PDFs template exists for the kind, and the Types tab does not show it.
- Related feedback [F]: **#393** (*failed*): "I have a template for "attestation", IDK where to put it". **#408**: "I selected the template, but I didn't get the expected document". **#534**: "document generator should use the templates". **#602**: "I'm supposed to change the document through a document editor".
- Dev data [D]: on `t_iteam_university`, 12 types carry a file and **8 of them have no placeholders**, so they are reference-only and never used for generation. On `t_iteam_sante_dev`, 11 of 13 are in the same state.
- "Create from scratch" produces a `.docx` that **loses headings, tables and images** (DOC-20).
- The large editor modal closes on a backdrop click and **throws away the work** (DOC-19).

### J5 — Staff file a student's CIN scan
1. Student record → **Documents** tab → choose a category, pick a file (no `accept` filter), **Upload**.
2. A 4 MB scan fails with an HTTP 413, although the form says "max 5 MB" (DOC-12).
3. Choosing **Visa** fails with "studentId, category, originalName and data are required" (DOC-13).
4. Delete is one click with no confirmation, and it is permanent. For a Manager it shows, then answers 403 (DOC-15).

---

## 5. Findings

Severity scale: **P0** critical, **P1** high, **P2** medium, **P3** low.
Category: **SEC** security/privacy · **FUN** functional defect · **GAP** missing capability · **UX** usability · **REL** reliability.

### P0 — Critical

#### DOC-01 · SEC · Unsanitised editor HTML rendered by a privileged, unsandboxed Chromium [S]
- **Role / scenario:** an Admin of any Enterprise school saves an editor template, then generates or previews a document.
- **Expected:** template HTML is restricted on the server to the tags and attributes the editor produces, and the renderer cannot reach the network or the local filesystem.
- **Actual:**
  - The only sanitiser runs in the browser (`sanitizeEditorHtml`, `DocumentsPage.tsx:123-172`).
  - The contract accepts any HTML up to 500 KB (`DocumentTemplateContentV2Schema`, `document.ts:103-111`). The plugin stores it as-is (`index.ts:410-419, 447-456`).
  - The gateway writes it into `in.html` and prints it with Chromium from a `file://` URL (`template-renderer.service.ts:240-261, 436-439`). The flags include `--no-sandbox` (`:53-62`), and the gateway runs from `/root` under PM2.
  - Any value placed into the template is HTML-escaped (`:240`); the *template itself* is not.
- **Reproduction (do on a throwaway local tenant only):** `PATCH /documents/types/:id` with `editorTemplate: {version:2, html:'<iframe src="file:///etc/hostname"></iframe><img src="http://127.0.0.1:9001/">'}` on a type that has a `pdfKind`, then `GET /documents/pdf/<kind>?studentId=…`. Check whether the file content or an internal request appears.
- **Impact:** if confirmed, a school administrator could read files on the shared server — including the PM2 config that holds every tenant's database credentials — or probe internal services such as MinIO on 127.0.0.1. That breaks the boundary between tenants.
  - Exposure is limited by the Enterprise tier and the Admin role.
  - It is classified P0 because a school admin is a *tenant* user, not a platform operator.
  - **Not verified at runtime**; whether snap confinement blocks it was not tested.
- **Recommendation:**
  1. Sanitise on the server with an allow-list (the same tag/attribute list as the client). Drop `<script>`, `<iframe>`, `<object>`, `<link>`, event handlers and non-`data:` URLs in `src`.
  2. Render with network access blocked: in the resident CDP session, deny every request whose scheme is not `data:` (`Fetch.enable`) — or set a strict CSP meta tag (`default-src 'none'; img-src data:; style-src 'unsafe-inline'`).
  3. Run Chromium as an unprivileged user.
  4. Add an e2e check that asserts a `file://`/`http://` reference is stripped.

### P1 — High

#### DOC-02 · GAP/FUN · Parent e-signature cannot be used from the application [S][D]
- **Role:** Parent.
- **Expected:** a parent sees the documents waiting for them and can sign.
- **Actual:**
  - `apiParentDocuments` and `apiParentSignDocument` exist (`api.ts:7450-7458`), and **no component imports them** (grep finds no caller in `apps/web/src`).
  - The Requests table shows "awaiting parent signature" (`DocumentsPage.tsx:716-722`) and offers no action.
  - The type editor still offers "Requires parent e-signature" (`:1559`), and the page subtitle promises "e-signatures" (`:332`).
- **Impact:** a promised feature does not exist for its only user. Documents flagged as needing a signature are issued unsigned anyway (DOC-03).
- **Recommendation:** add a "Sign" action on parent rows where `requiresSignature && !signedBy && status ≠ rejected`, behind a confirmation that names the document and the child. Until then, hide the flag.

#### DOC-03 · FUN · "Requires signature" is not enforced [S]
- **Role:** Admin/Manager processing a request.
- **Expected:** a request whose type requires a parent signature cannot become `ready`/`delivered` before it is signed, unless staff explicitly override.
- **Actual:** `updateStatus` checks only the transition graph (`index.ts:883-904`). The signature fields are never consulted.
- **Impact:** the flag is decorative; schools may believe they hold consent they do not have.
- **Recommendation:** refuse the move to `ready` when a signature is required and missing (with a clear message), or add an explicit staff override that is recorded.

#### DOC-04 · FUN · The rendered document follows the request's *kind*, not the requested *type* [S]
- **Role:** every role downloading or generating a request PDF.
- **Expected:** a request for type "Attestation de scolarité (bilingue)" renders that type's template.
- **Actual:**
  - `downloadRequestPdf` calls `renderPdf(request.pdfKind, studentId…)` (`documents.controller.ts:956-974`). The staff "PDF" button does the same (`DocumentsPage.tsx:729`).
  - `tryTemplateOverride` then uses the Generated-PDFs template for the kind if one exists (`:279-286`). Otherwise it uses `getTypeByPdfKind`, which picks the finance default or the **lowest id** among all active types of that kind (`index.ts:656-664`).
- **Reproduction:** create two active types A and B, both `enrollment-certificate`, each with a different tokenised `.docx`. Request B, mark it ready, download it: you get A's layout.
- **Impact:** wrong official document, with no warning. It also means type templates are silently ignored once a Generated-PDFs template exists.
- **Recommendation:** pass `typeId` into the render path for request downloads. Precedence: the requested type's template → the generated-kind template → built-in. Show on the Types tab which template will actually be used.

#### DOC-05 · GAP · Nothing that is issued is kept [S]
- **Role:** Registrar, student, and any third party who receives a certificate.
- **Expected (realistic institutional need):** an issued attestation has a register number and an issue date, its exact bytes are kept, and it can be checked later.
- **Actual:**
  - Every download re-renders from live data (`downloadRequestPdf` → `renderPdf`). There is no stored copy (unless staff uploaded an edited PDF), no sequence number, and no hash.
  - `printDate` is the date of *this* render (`documents.controller.ts:~368`).
  - The codebase already has the right pattern: the internships PFE letter and PV are rendered once and **stored locked with a sha256** (`docs/claude-spec.md`, "Internships PFE workflow").
- **Impact:** an attestation re-downloaded after a programme or status change says something different from what was issued. The school cannot prove what it delivered, and a forged copy cannot be detected.
- **Recommendation:** on `ready`, render once, store the PDF with a sha256 and a per-school register number, and always serve that stored copy afterwards. Later: a verification code or URL printed on the document.

#### DOC-06 · REL · Deleting a document type erases its whole request history [S]
- **Role:** Admin.
- **Expected:** a type with history can be retired without losing the ledger.
- **Actual:**
  - `type_id … REFERENCES documents__document_type(id) ON DELETE CASCADE` (`index.ts:193`). `deleteType` is a hard `DELETE` (`:471-480`).
  - The confirmation does warn: "its requests will be removed too" (`DocumentsPage.tsx:1256`).
  - The `deleted_at` column (migration 0004) is unused.
  - The plugin emits no event per deleted request. The audit interceptor records only the `DELETE /documents/types/:id` call.
- **Impact:** one confirmation click destroys the school's record of every certificate issued under that type, with no way back. The safer alternative already exists ("Active" switch, Show inactive) and is not steered to.
- **Recommendation:** refuse deletion of a type that has requests (offer "Deactivate" instead), or soft-delete through `deleted_at`. Change the foreign key to `RESTRICT` in a new migration.

#### DOC-07 · UX · Student choice is an unfiltered native `<select>` [S]
- **Role:** Admin/Manager using **New request** or **Generate & send**.
- **Expected:** the searchable `StudentPicker`, as CLAUDE.md requires ("Student pickers: use `StudentPicker`/`EntityPicker` (thousands of rows)").
- **Actual:** `apiListStudents()` with no filter, rendered as `<select>` (`DocumentsPage.tsx:863-868, 901-904, 945, 984-987`). `iteam_university` holds about 2,050 students with many common names. Records are per academic year, so the same person may appear more than once (not verified).
- **Impact:** in practice, staff cannot pick the right student.
- **Recommendation:** replace both with `StudentPicker` (year-aware), and show the email or student code next to the name.

#### DOC-08 · GAP · No notifications in either direction [S]
- **Role:** Student and Parent (status changes); staff (new requests).
- **Expected:** a notification (in-app, and optionally web-push or e-mail) when a request is created, rejected, ready or delivered.
- **Actual:** the plugin emits `documents.request.created`/`status-changed` (`index.ts:757, 900`), but **nothing subscribes** except the signer confirmation mail (`mail.service.ts:284-311`). The notifications plugin has no documents handler.
- **Impact:** students must poll. Staff are not told a request arrived. This directly feeds reports like #590.
- **Recommendation:** subscribe in the notifications plugin: created → users holding staff documents write; status-changed → the student and linked parents. Push relays it for free once notifications exist.

#### DOC-09 · UX/GAP · Reject is one click, final, and silent [S]
- **Role:** Staff (action) and Student (outcome).
- **Expected:** a confirmation, a required reason shown to the student, and ideally a way to undo.
- **Actual:**
  - The "Reject" button calls `setStatus` directly (`DocumentsPage.tsx:791-804`; `StudentDetailPage.tsx:1589`).
  - `rejected` is final (`TRANSITIONS`).
  - There is no reason field (`notes` is the requester's text and cannot be changed afterwards — see the comment at `documents.controller.ts:892-894`).
- **Impact:** a mis-click cannot be undone, and the student never learns why.
- **Recommendation:** a confirm dialog with a required "reason" field (a new column), shown on the student's row and in the notification.

### P2 — Medium

#### DOC-10 · FUN · The student loses the download once the request is "delivered" [S][F]
- **Actual:** the button condition is `r.status === 'ready'` (`DocumentsPage.tsx:768`), while the backend allows `ready` **and** `delivered` (`documents.controller.ts:948`).
- **Impact:** the student has to ask again for a document already issued to them.
- **Recommendation:** show the button for both statuses.

#### DOC-11 · UX · "Ready" for manual types does not tell the student what to do [S][F]
- **Actual:** types without a `pdfKind` and without an edited PDF become "Ready" with no download and no text. This is the original #590 complaint, fixed only for generated kinds.
- **Recommendation:** a per-type "collection instructions" text (for example, "à retirer au bureau de la scolarité"), shown when the request is ready. Or require an uploaded PDF before such a type can be marked ready.

#### DOC-12 · FUN · The real upload limit is about 3.7 MB, not the advertised 5 MB [S]
- **Actual:**
  - Express JSON body limit is `5mb` for `/documents` (`apps/gateway/src/main.ts:59`; only `/internships` gets 15 MB, `:58`).
  - Files travel as base64 (×4/3), so the body cap is reached at about 3.75 MB of file.
  - The form says "File (max 5 MB)" and the controller says "file is larger than 5MB". A 4 MB scan gets a generic 413.
  - The same applies to template uploads.
- **Recommendation:** raise the route's body limit to about 7 MB (as was done for internships), or state 3.5 MB everywhere. Check the size in the browser before reading the file.

#### DOC-13 · FUN · Category "Visa" is offered and then refused with a misleading error [S]
- **Actual:**
  - The web mirror (`api.ts:7285`) and the gateway allow-list (`documents.controller.ts:1087`) include `visa`.
  - The contract enum does not (`document.ts:169`).
  - The plugin's zod parse fails and answers "studentId, category, originalName and data are required" (`index.ts:972-973`).
- **Recommendation:** add `visa` to the contract enum (no migration is needed: the column is `TEXT`). Return the real zod message.

#### DOC-14 · SEC · Student files are not content-checked [S]
- **Actual:**
  - Any bytes are accepted, and the client-declared MIME type is stored and served back as `Content-Type` (`documents.controller.ts:1093-1111`).
  - The input has no `accept` (`StudentDetailPage.tsx:1509-1514`). There is no malware scan.
  - Mitigations in place: `Content-Disposition: attachment` and the global `X-Content-Type-Options: nosniff` (`security-headers.middleware.ts:26`).
  - The same gateway already has `internships/upload-safety.ts`, which sniffs content by magic bytes and serves a fixed type.
- **Impact:** low exploitability today, but ID-document storage accepts arbitrary executables and HTML.
- **Recommendation:** reuse `upload-safety.ts` (pdf/png/jpeg/docx) for student files, and store the *sniffed* type. Consider ClamAV for uploads by students or parents, once such uploads exist.

#### DOC-15 · UX/FUN · Deleting a student file: shown to Managers who cannot do it, with no confirmation [S]
- **Actual:**
  - `staff = Admin || Manager` (`StudentDetailPage.tsx:225, 975`) shows the trash icon.
  - The route is `@Roles('Admin')` (`documents.controller.ts:1116-1122`; its comment says "Admin/Manager").
  - The click deletes immediately, and the delete is hard (`index.ts:1015-1024`).
- **Recommendation:** use a `ConfirmModal`, and hide the button for Managers — or grant them the right deliberately.

#### DOC-16 · UX · Archiving hides open requests from the student [S]
- **Actual:**
  - The plugin archives any status (`index.ts:792-808`); the UI offers Archive on `requested`/`ready` rows (`DocumentsPage.tsx:805-813`).
  - The contract and controller comments say "delivered/rejected" (`document.ts:154`, `documents.controller.ts:1043`).
  - Archived rows vanish from the student's list (`getByStudent … archived_at IS NULL`, `index.ts:937`).
- **Impact:** a pending request disappears from the student's view without an answer.
- **Recommendation:** allow archiving only for final statuses (as documented), or reject-with-reason first.

#### DOC-17 · UX · Four overlapping template mechanisms with silent precedence [S][F]
- See J4.
- **Recommendation:** one "Templates" screen listing each output kind with **the single template that will be used** and where it comes from, plus one action to replace or preview it. Make the Types tab show "overridden by …" when relevant. Feedback #393/#408/#534/#602 [F] show admins repeatedly failing to work this out.

#### DOC-18 · UX · The request queue is hard to reach and to search [S]
- **Actual:**
  - Staff land on the configuration tab (`DocumentsPage.tsx:319`).
  - The Requests tab offers status chips only: no search by student name or ID, no type filter, no date range, no "oldest first".
  - The whole list is fetched and paged in the browser (`:537, 620`).
- **Recommendation:**
  - Default to Requests, filtered to "Requested", with a count.
  - Add search and type filters.
  - Do the paging on the server once requests number in the thousands.

#### DOC-19 · UX/A11y · Three hand-rolled modals bypass the shared `Modal` [S]
- **Actual:**
  - `NewRequestModal`, `GenerateSendModal` and `TypeModal` use their own `createPortal(…, modalHost())` overlay (`DocumentsPage.tsx:886, 974, 1513`). They have no `role="dialog"`/`aria-modal`, no Escape, no focus trap and no focus return — everything the shared `ui/Modal.tsx` provides (`:43-45, 104-137`).
  - `TypeModal` closes on a backdrop click and **discards an unsaved template** (`:1514`).
  - The editor uses `window.prompt`/`window.confirm` for tables and images (`:1396-1427`) and the deprecated `document.execCommand`.
  - Icon-only buttons (edit/delete type) have no accessible name (`:1222-1223`).
- **Recommendation:**
  - Move to `Modal`/`ConfirmModal`.
  - Ask before discarding unsaved changes.
  - Replace the prompts with small inline forms.
  - Add `aria-label` to icon-only buttons.

#### DOC-20 · FUN · "Create from scratch" saves a degraded `.docx` [S]
- **Actual:**
  - `buildDocxFromEditor` for v2 flattens the HTML to plain-text paragraphs (`DocumentsPage.tsx:202-209`), so headings, tables, images and alignment are lost.
  - The upload then clears `editor_template` on the server (`index.ts:509`), and the client re-patches it (`:1485`).
  - Rendering uses the editor HTML (editor wins, `documents.controller.ts:304-305`), so the PDF is correct. But the `.docx` shown as the type's "Custom template" is not what is printed.
  - If the upload step fails, the type exists half-created, and retrying hits "already exists".
- **Recommendation:** do not attach a lossy `.docx`. Keep the editor as the source and offer "Export .docx" separately (that button already exists).

#### DOC-21 · UX · Mobile layout overflows [S]
- **Actual:**
  - The Requests toolbar is `flex justify-between` holding a non-wrapping chip group (5–6 chips) plus up to three buttons (`DocumentsPage.tsx:627-672`). At phone width this exceeds the screen.
  - The tables (6–8 columns) rely on horizontal scrolling, with up to five action buttons per row.
- **Impact:** students and parents mostly use phones, and they are the ones who read this list.
- **Recommendation:** wrap the chips, and use a card list below `sm` for the requests table.
- *Not verified in a browser.*

#### DOC-31 · FUN · Two internship template kinds cannot be configured [S]
- **Actual:**
  - The contract lists `internship-lettre-affectation` and `internship-pv-jury` (`document.ts:67-68`). The PFE workflow renders both from school templates.
  - The web mirror `GENERATED_DOCUMENT_TEMPLATE_KINDS` (`api.ts:~7010-7042`) and `GENERATED_KIND_LABEL` (`DocumentsPage.tsx:266-297`) stop at `internship-cahier-charges`, so the Generated PDFs tab never offers them.
- **Recommendation:** add both kinds to the web mirror and to the labels.

### P3 — Low

| ID | Cat. | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| DOC-22 | UX | The Admin has no "New request" button; a Manager does. | `DocumentsPage.tsx:520` | Same rule for both staff roles. |
| DOC-23 | UX/i18n | Plugin and gateway error strings are English, shown raw to French users ("file is larger than 5MB", "invalid status transition…"). One template error is French whatever the UI language (`documents.controller.ts:316-320`). The CSV export has English headers and raw status slugs (`DocumentsPage.tsx:556-566`). | [S] | Map known errors through `msg()` tables, and localise the CSV. |
| DOC-24 | SEC | Downloads of ID scans and certificates are not audit-logged (the interceptor logs only mutating methods). | `audit.interceptor.ts:21-36` | Record `student/files/:id` and request downloads. |
| DOC-25 | UX | Download filenames strip every non-ASCII character (`relevé.pdf` → `relev.pdf`; Arabic names → `.pdf`). | `documents.controller.ts:703, 799, 1110` | Add an RFC 5987 `filename*=UTF-8''…`. |
| DOC-26 | REL | All bytes sit in Postgres `BYTEA` and travel base64 over the bus (a 5 MB file becomes ~7 MB strings several times over). MinIO is deployed but unused here. | `index.ts:948-992`; spec "MinIO" | Move large objects to the existing `storage.ts` when volume grows. |
| DOC-27 | GAP | A student cannot cancel a request. Identical repeat requests are accepted with no warning. | `index.ts:740-762` | "Withdraw" while `requested`, and warn about duplicates. |
| DOC-28 | SEC | Students and parents can list inactive types and download any type's template file. | `documents.controller.ts:622-626, 792-801` | Restrict template download to staff; return only active types to scoped callers. |
| DOC-29 | UX | Granting a Teacher `documents` silently means class-wide access to roster ID scans; the roles UI does not say so. | `scope.service.ts:305`; `role.ts` | Explain it in the permission matrix, or split "student files" into its own key. |
| DOC-30 | GAP | No bulk generation (for example, every enrolment certificate for a class) and no bulk status change. | No such route in the controller | Add a class-level "generate all / mark all ready". |

---

## 6. Scores

| Dimension | Score | Evidence |
|---|---:|---|
| Usability | **2/5** | Unfiltered student selects (DOC-07), configuration tab first (DOC-18), silent rejection (DOC-09), four template mechanisms (DOC-17). Usable by a trained registrar; repeated admin confusion in feedback #393/#408/#534/#602. |
| Workflow completeness | **2/5** | Lifecycle graph enforced ✅. Missing: signature UI (DOC-02), enforcement (DOC-03), notifications (DOC-08), reasons (DOC-09), issued copies (DOC-05), cancellation (DOC-27). |
| Navigation | **3/5** | One route with role-aware labels ✅. Student files live elsewhere (student record), the queue is not the default, and the Teacher label is dead. |
| Document organization | **2/5** | Categories are informational only; no folders, tags, expiry or retention; 7 fixed student-file categories, one of them broken (DOC-13). |
| Upload/download | **2/5** | Real cap below the stated one (DOC-12), no content checks (DOC-14), download lost after delivery (DOC-10), mangled filenames (DOC-25). Corrected-PDF upload and template validation at upload time are good ✅. |
| Search/retrieval | **1/5** | Status chips only, no search, client-side paging (DOC-18). |
| Permissions clarity | **3/5** | Server side is strong and consistent ✅. UI mismatches: Manager delete (DOC-15), Admin cannot "New request" (DOC-22), the Teacher grant's hidden reach (DOC-29). |
| Error handling | **3/5** | Loud, actionable template failures ✅ (feedback #408 fix), confirmations on type/template deletes ✅. Misleading errors (DOC-13, DOC-12), English-only messages (DOC-23), no confirmation on reject or file delete. |
| Mobile usability | **2/5** | Overflowing toolbar, wide tables, multi-button rows (DOC-21). Static only. |
| Accessibility | **2/5** | Three modals without dialog semantics, Escape or focus trap; `window.prompt` editor; unlabeled icon buttons (DOC-19). The shared `Modal` is good where it is used ✅. |
| Reliability | **3/5** | Transactions, `FOR UPDATE` on status/sign ✅, idempotent migrations ✅, resident Chromium with timeout ✅, 120 e2e checks ✅. Cascade delete (DOC-06), no stored issued copies (DOC-05), half-created types (DOC-20). |
| Security/privacy | **2/5** | Tenant isolation by schema ✅; tier + role + row scope on every route ✅; files never served without an owner check ✅. Unsanitised server-rendered HTML (DOC-01), unchecked uploads (DOC-14), unaudited downloads of ID documents (DOC-24). |

---

## 7. Improvement roadmap

### Critical fixes (before calling it institution-ready)
1. **DOC-01:** sanitise editor HTML on the server, block network and file access in the renderer, run Chromium unprivileged.
2. **DOC-04:** render the *requested type's* template.
3. **DOC-06:** stop the cascading delete; deactivate instead.
4. **DOC-02 + DOC-03:** either ship the parent "Sign" action and enforce it, or hide the signature option until then.

### Functional improvements
5. **DOC-05:** store the issued PDF (sha256 + register number) when a request becomes `ready`, and serve that copy from then on.
6. **DOC-08:** notifications for created / rejected / ready / delivered.
7. **DOC-09:** rejection reason + confirmation.
8. **DOC-10, DOC-11:** keep the download after delivery; collection instructions for manual types.
9. **DOC-12, DOC-13, DOC-31:** fix the real size cap, the `visa` category, and the two missing template kinds.
10. **DOC-14, DOC-15, DOC-16:** content-sniffed uploads, confirmed deletes, final-status-only archiving.

### UX improvements
11. **DOC-07:** `StudentPicker` everywhere a student is chosen.
12. **DOC-18:** queue first, search and filters, server paging.
13. **DOC-17:** one "which template is used" screen.
14. **DOC-19, DOC-21:** shared `Modal`, unsaved-changes guard, mobile card layout.
15. **DOC-20, DOC-22, DOC-23, DOC-25:** editor `.docx`, Admin parity, French error messages, UTF-8 filenames.

### Future enhancements
- Student and parent uploads of required documents, with staff validation (`pending/validated/rejected`, as the internships module already does).
- Per-category expiry dates (CIN, visa, residence permit) with reminders.
- A verification QR code or URL on issued attestations.
- Bulk class-level generation (DOC-30).
- Retention policy and purge for files of students who left.
- Object storage (DOC-26).
- Download audit trail (DOC-24).

---

## 8. Testing coverage and limitations

### What exists
- `npm run e2e:documents` (`apps/server/src/documents.e2e.ts`), **120 checks**. It covers:
  - the generated-template catalogue and role refusals;
  - type CRUD and duplicate names;
  - editor templates v1/v2 and legacy `{{ }}`;
  - request lifecycle and invalid transitions;
  - edited PDF upload (manager OK, student 403);
  - student download only once ready, and another student's download → 404;
  - parent sign / double sign / unlinked parent 403 / rejected → 400;
  - archive / restore;
  - PDF kinds, transcript, template-backed render with `X-Document-Source: template`;
  - student file upload / size / category / owner-only download / delete;
  - tenant isolation of types (acme vs globex); 401 without a token;
  - finance default selection; malformed and corrupt templates → 400;
  - template fields.
- **Not covered by the suite:** DOC-01 (HTML sanitisation), DOC-04 (two types sharing one kind), DOC-06 (cascade), DOC-03, DOC-10, DOC-12 (body-parser cap), DOC-13 (`visa`), any UI behaviour, mobile, accessibility.

### What I ran
- **Static reading** of the plugin, contracts, gateway controller and renderer, the portal routes, `DocumentsPage.tsx`, the student-record `DocumentsTab`, `api.ts`, navigation and role defaults.
- **User feedback history** through `scripts/list-feedback.mjs` (prod and dev), read-only.
- **One read-only aggregate query on the dev database** (session `default_transaction_read_only=on`, counts only, no row content). Results:
  - `t_iteam_university` (dev): 14 types, 12 active. 12 carry a file and 8 of those have no placeholders. 8 types are manual (no `pdf_kind`); 3 require a signature. 4 requests (2 ready, 2 delivered), **0 signed**, 0 student files.
  - `t_iteam_sante_dev`: 14 types; 13 with a file, 11 of them without placeholders; 5 requests.
  - The script stopped on a later dev schema with no `is_active` column (a tenant schema not migrated past documents 0006 — probably a leftover from an e2e run; not investigated).

### What I did not run, and why
- **`e2e:documents` was not executed.** It provisions tenants, switches subscriptions and writes rows in the shared database, which conflicts with this audit's read-only rule.
- **Production database counts were not collected.** The read-only query against prod was blocked by the session's permission policy. Real volumes (number of requests, files, signatures) are therefore unknown; the dev counts above are only indicative.
- **The UI was not exercised in a browser** (project policy: no Playwright in this loop). Every UX, mobile and accessibility finding is static. **DOC-01 was not reproduced.** Its P0 rating rests on the code path and must be confirmed on a throwaway local tenant.
- The live `roles.permissions` rows per school were not read. A school may have customised them, so §3 shows **defaults**.

---

## 9. Final assessment

1. **Can non-technical users use this module on their own?**
   - Students: partly. They can request, but they cannot follow up reliably (no notifications, no reasons, download lost after delivery).
   - Parents: no, for signing; they can see their children's requests.
   - Administrators: only with training. Template setup is a maze (DOC-17), and the student selector is unusable at scale (DOC-07).

2. **Does it meet realistic university and training-centre needs?**
   - It meets the **generate-and-print** need: certificates, receipts and transcripts in the school's own layout.
   - It does **not** meet the **registry** need: no issued copy, number or verification (DOC-05), destructible history (DOC-06), no rejection trail.
   - It does not meet the **student-file** needs: no student upload, no validation, no expiry.

3. **Are the workflows complete and coherent?**
   - The status graph is coherent.
   - Around it, the workflow has holes: an unenforced and unusable signature, an archive that hides open requests, the requested type not honoured, nobody notified.

4. **Are permissions correct and understandable?**
   - **Correct on the server:** tier, role and row scope on every route, owner checks before any file bytes are sent, tenant isolation by schema. DOC-01 is the exception: a rendering flaw, not a permission flaw.
   - **Less clear in the UI:** a delete button shown to Managers who cannot use it, an Admin without "New request", and a Teacher grant whose reach is invisible.

5. **Are existing features over-complicated or poorly exposed?**
   - Yes. Four template mechanisms with hidden precedence.
   - A configuration tab where the work queue should be.
   - Student files only on the staff student record.
   - Signature APIs with no screen.
   - Student and parent file upload exists in the API with no UI.

6. **Which important capabilities are missing?**
   - Notifications; rejection reasons.
   - An issued-document register with stored copies and verification.
   - The parent signature screen.
   - Student and parent upload of required documents with staff validation.
   - Search and filters on the queue.
   - Bulk generation; expiry and retention.

7. **Five highest-priority improvements:**
   1. DOC-01 — server-side HTML sanitisation and a confined renderer.
   2. DOC-04 — render the requested type's template.
   3. DOC-02/03 — make the signature real (screen + enforcement) or hide it.
   4. DOC-05 + DOC-06 — keep what was issued and never cascade-delete history.
   5. DOC-07 + DOC-08 + DOC-18 — searchable student picker, notifications, a queue-first screen with search.

8. **Is it ready for real institutional deployment?**
   - **As a staff-only generator of official PDFs: yes, once DOC-01 and DOC-04 are fixed.**
   - **As a self-service document desk for students and parents, or as the school's document register: no.** The P1 items in §5 need to be closed first.
