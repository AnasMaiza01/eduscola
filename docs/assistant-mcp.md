# Operational assistant (MCP)

The AI assistant of the dashboard: a right sidebar that answers questions with
live school data and **prepares** changes that run only after the user approves
them. Enterprise plan (`ai` feature). Model: Claude Haiku 5.5 through core's
`AiService` (unchanged provider layer, metered per school).

## How a message travels

```
browser ──POST /ai/assistant/chat──▶ gateway: AssistantService (the loop)
                                        │  core.aiConverse (bus) ──▶ core AiService ──▶ Claude
                                        │  MCP client (Streamable HTTP, loopback, user's session)
                                        ▼
                                     gateway: POST /mcp  (McpServer, one per request)
                                        │  read tool  → ApiClient → the same REST route the UI calls
                                        │  write tool → prepare → ai-assistant plugin: pending action
                                        ▼
browser ◀── answer + tool indicators + action cards
browser ──POST /ai/assistant/actions/:id/approve──▶ AssistantActions.approve → ApiClient → REST route
```

- The browser talks only to `/ai/assistant/*`. It never reaches the model or MCP.
- The MCP server lives in the gateway (`apps/gateway/src/assistant/`), built with
  the official `@modelcontextprotocol/sdk` (1.x). `@nestjs/mcp` needs NestJS 12
  and the SDK's v2 packages, so it is not used; revisit after a NestJS upgrade.
- The endpoint is stateless: every request gets its own `McpServer` + transport,
  bound to the caller `AuthGuard` verified. No MCP session exists to steal.
- A tool **never** holds business logic or SQL. It validates its arguments (zod)
  and calls an existing gateway route over loopback with the user's own token,
  school, academic year and User-Agent (`caller.ts`, `api-client.ts`). So the
  plan check, role permissions, row-level `ScopeService`, validation, audit
  interceptor and rate limit of that route all apply, exactly as for a click.

## Two-phase rule (the part not to break)

`actions.service.ts` is the only place a change is prepared or executed.

1. **Prepare** — reachable by the model through an MCP write tool. Validates,
   reads the current values, classifies risk, stores a `pending` action. Changes
   nothing. The tool's answer says "awaiting_user_approval".
2. **Approve** — reachable only from `POST /ai/assistant/actions/:id/approve`,
   i.e. the user's own request. No MCP tool approves or executes.

What an approval checks, in order:

| Check | Refusal |
|---|---|
| Action belongs to this user, in this school (store filters on the session's user id inside the tenant schema) | 404 |
| Still `pending` | 409 |
| The user's role may still use the tool | 403, action stays pending |
| Critical: the 6-character code shown on the card (never sent to the model) | 400, action stays pending |
| Atomic claim: one `UPDATE … WHERE status='pending' AND user_id=… AND expires_at>now()` | 409 (replay, double click, expired, rejected) |
| Stored arguments intact (hash), still valid (zod), same risk class | 409 `failed` |
| Data unchanged since preparation (the tool prepares again; version hash must match) | 409 `stale` |

Then the tool's `execute` runs once and the action ends `executed` or `failed`.

Risk is a property of the tool in the catalogue. `riskOf(args)` may raise it by
a deterministic rule and can never lower it (`riskFor`). The model has no say.

| Risk | Meaning | Deadline | Extra |
|---|---|---|---|
| low | read-only, runs at once | — | — |
| medium | one record, routine | 15 min | — |
| high | status, grade, bulk | 10 min | — |
| critical | destructive / large bulk | 5 min | typed confirmation code |

A user may hold at most 10 pending actions.

## Tools

| Tool | Risk | Route behind it | Who |
|---|---|---|---|
| `students_search` | low | `GET /students` | `students` view |
| `student_get` | low | `GET /students/:id` | Admin/Manager |
| `student_update` | medium | `PATCH /students/:id` (9 whitelisted fields) | Admin/Manager |
| `student_set_status` | high | `PATCH /students/:id` | Admin/Manager |
| `students_assign_class` | high, critical above 10 students | `POST /students/assign-batch` | Admin/Manager |
| `student_delete` | critical | `DELETE /students/:id` | Admin/Manager |
| `classes_list`, `class_roster` | low | `GET /classes`, `/classes/:id/students` | `classes` view |
| `programs_list`, `modules_list`, `courses_list` | low | `GET /programs`, `/modules`, `/courses` | matching view |
| `grades_list` | low | `GET /grades` (one student or one class) | `grades` view |
| `retake_marks` | low | `GET /grades?category=rattrapage` — the whole school in one call, grouped per student | `grades` view |
| `jury_results` | low | with a class: `POST /deliberation/compute` (a preview, nothing stored); without: `GET /deliberation`, the latest saved PV of each class. Filters `decision` (admitted / not_admitted) and `retakeOnly` | Admin |
| `grade_update` | high | `PATCH /grades/:id` | `grades` write |
| `attendance_sessions`, `attendance_student` | low | `GET /attendance/sessions`, `/attendance/students/:id` | `attendance` view |
| `attendance_update_record` | medium | `PATCH /attendance/sessions/:id/records/:studentId` | `attendance` write |
| `academic_years_list`, `calendar_events` | low | `GET /academic-years`, `/calendar/events` | signed in |
| `calendar_event_create` | medium | `POST /calendar/events` | Admin/Manager |
| `document_types_list`, `document_requests_list` | low | `GET /documents/types`, `/documents/requests` | `documents` view |
| `document_request_set_status` | medium, high for `rejected` | `PATCH /documents/requests/:id/status` | Admin/Manager |
| `internships_list`, `internship_overview` | low | `GET /internships`, `/:id/overview`, `/:id/documents` | `internships` view |
| `internship_transition` | high | `POST /internships/:id/transition` (never `override`) | `internships` write + the route's own rules |
| `statistics` | low | `GET /statistics/:section` | Admin/Manager, `statistics` |
| `report_problem` | medium | `POST /feedback` (type, description ≤ 2 000, page path; no screenshot) | every signed-in user. User decision 2026-11-27: the assistant may send a problem report when the user asks. Its text feeds the AI Fixer, so it is a Prepare tool like any change: the full text is on the card and only the user's approval sends it. The widget itself stays `data-assistant-ignore` |
| `open_page` | low | none: returns a destination from a fixed page list (`tools/navigation.ts`) | the page's own feature and role; checked by the MCP server before the browser navigates |
| `ui_read`, `ui_click`, `ui_fill` | low (server) | none: the step runs in the user's browser, as the user — see "Working on the screen" | every role with `ai` |

The page list in `tools/navigation.ts` mirrors the sidebar (`AppShell.tsx`) and the route table: add a page there when a sidebar entry or a tab people ask for by name is added. Each page carries its French label and an `aka` list of the names people say ("académique", "filières", "réinscriptions"), which the tool description gives to the model.

Adding a tool = one entry in `tools/*.ts` (`readTool` / `writeTool`). A write
tool needs `prepare` (reads only; returns the subject, the old → new values and
the `version` to compare at approval) and `execute`. Shape results with `pick` /
`page`: a field that is not listed never reaches the model. Student contact
details, identity numbers, family, address, photo and money are not exposed.

Adding an MCP server = one more entry in `AssistantService.servers()`; its tools
are namespaced `<server>__<tool>`. An external server's write tools would not go
through the approval rule above, so only add one that is read-only or trusted.

## Lookup budget (searching the whole school)

A question about the whole school ("find a student who sat a retake and did not
pass") must not turn into one lookup per class: on 2026-12-01 such a question
read the marks of ~60 classes one after the other, used up the user's minute of
tool calls (`CALLS_PER_MINUTE` in `mcp.server.ts`) and found nothing. Three
things prevent it:

- **School-wide tools.** `retake_marks` and `jury_results` answer for every
  class in one call. When a new kind of "who/which … in the school" question
  comes up, add a tool over a route that already answers it school-wide rather
  than letting the model loop over a per-record tool.
- **A budget in the loop** (`assistant.service.ts`): at most
  `MAX_CALLS_PER_ROUND` (10) tool calls are run per model step and
  `MAX_TOOL_CALLS` (30) per user message. Calls beyond that are not run: they
  come back as an error telling the model to use a school-wide tool or to
  report what it covered and ask the user to narrow. They leave no indicator.
- **The prompt**: reading needs no permission; look things up the cheap way;
  more than five lookups of the same kind is the wrong approach; a refusal for
  volume means stop and report.

The panel groups identical indicators ("Consulter des notes ×12").

## Working on the screen

The assistant can use the user's screen the way the user would: read it,
click a control, type into fields. Files: `tools/screen.ts` (the three tools),
`screen-view.ts` (the screen as the model reads it), `assistant.service.ts`
(the paused turn), `apps/web/src/components/assistantScreen.ts` (reading the
screen, carrying out steps, the request guard).

```
browser ──POST /chat {message, page, screen}──▶ loop: ui_read is answered from that screen
browser ◀── {message: null, turn: {id, steps}} ── loop pauses on ui_click / ui_fill / open_page
browser: carries the steps out (approval cards in the conversation), reads the screen again
browser ──POST /turns/:id/continue {results, screen}──▶ loop goes on … until an answer
```

- **The screen** is read by the browser: visible text and the controls, in
  document order, each control with a ref (`data-assistant-ref="e12"`). With a
  modal open only the modal is read and only it can be used. Password values
  are never sent. The assistant's own panel and the problem-report widget carry
  `data-assistant-ignore`: never read, never clicked (the model can never press
  an Approve button). The screen is DATA in the prompt, and it is not stored:
  only the question and the answer are kept.
- **Steps** come back from the MCP server as `_meta['eduscola/screen']` (validated
  there, run nowhere server-side). The loop checks every ref is on the latest
  screen, holds at most 20 steps and 12 model rounds per message, and parks the
  turn in memory for 15 minutes (single gateway process, like the rate counters;
  a restart drops a waiting turn and the browser shows "ask again"). Only the
  user who started a turn, in the same school, can continue it, once.
  `open_page` is a `navigate` step too, so the assistant can go on from the page
  it opened.
- **Approval — the rule not to break.** While the assistant works, the browser
  wraps `fetch`: any request but GET/HEAD/OPTIONS (other than `/ai/assistant/*`
  and the page-view beacon) waits for the user's Approve on a card in the
  conversation, whatever control triggered it; declined = the request throws and
  is never sent. Clicks that look like a commit (a submit button, a save/send/
  delete/validate… label, a dialog's action button) ask BEFORE the click, with
  the form's fields on the card, and are marked "asks approval" on the screen.
  The browser decides this from the real element, never from the model or the
  server. The guard stays on between steps and 3 s after the turn. Stop (in the
  panel) declines what is waiting and ends the turn without another model call.
- Whatever a click triggers goes through the same route, permissions,
  `ScopeService` and audit as the user's own click. The server-side two-phase
  rule above is unchanged; prefer a "Prepare" tool when one covers the change.

## Storage

`ai-assistant` plugin (`plugins/ai-assistant/src/store.ts`), shared placement:
`ai_assistant__conversation`, `ai_assistant__message`, `ai_assistant__action`.
Titles, message text, action arguments and old/new values are encrypted at rest
(`encryptField`). No foreign keys: the plugin deletes a conversation's rows.

## Run it locally

```
npm run prisma:migrate        # creates the three tables in every dev school
npm run core && npm run gateway   # or: pm2 restart eduscola2-backend
cd apps/web && npm run dev
```

Needs `ANTHROPIC_API_KEY` in `.env` (`test-mock` = offline scripted mock) and a
school on the Enterprise plan. Open the dashboard and press the bottom-right
button. Optional: `ASSISTANT_MESSAGES_PER_HOUR` (default 60 per user).

Gates: `npm run e2e:assistant-mcp` (offline, 151 checks), `npm run build`,
`npm run boundaries`, `web:typecheck`, `i18n:check`, `test:i18n`,
`test:ui:typecheck`. Browser spec: `apps/web/tests/e2e/ai-analytics.spec.ts`.

## Known limits

- Screen work: a page that saves on a timer more than 3 s after the assistant's
  last step is outside the guard (none does today); a waiting turn lives in the
  gateway process's memory; images, file uploads and other sites are out of
  reach.
- Answers are not streamed: the sidebar shows "Thinking…" then the whole answer,
  with the tool indicators after the fact.
- With `RATE_LIMIT=true`, a chat message spends the user's own request budget
  (MCP handshake + each tool's API calls).
- Action titles and field labels are French/English; record values (statuses,
  names) are shown as stored.
- Rate-limit counters are in memory, per gateway process.
- `POST /ai/ask` (the old single-turn endpoint) still exists; the web app no
  longer calls it.
