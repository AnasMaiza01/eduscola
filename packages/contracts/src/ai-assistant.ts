import { z } from 'zod';

/**
 * AI Assistant contracts. A natural-language question, optionally scoped to a
 * data context; the plugin fetches the relevant data over the bus, builds a
 * prompt, and asks the platform's language model. Enterprise-gated (@Feature('ai')).
 */

export const AI_CONTEXTS = ['general', 'students', 'teachers', 'classes', 'grades', 'attendance', 'payments'] as const;
export type AiContext = (typeof AI_CONTEXTS)[number];

/** One line of on-screen text: no control characters (the prompt is line-structured), bounded. */
const screenText = (max: number) => z.string().trim().max(max).regex(/^[^\u0000-\u001f\u007f]*$/);

/**
 * Where the asker is in the app when they ask: "this page", "this tab", "the link"
 * mean something only with it. Read from the browser (location + what the screen
 * shows), so it is the asker's own view, never data they could not already see;
 * it only steers the answer and is never used to fetch or authorize anything.
 */
export const AssistantPageSchema = z.object({
  url: screenText(1000).regex(/^https?:\/\//i).optional(),
  path: screenText(500).regex(/^\//),
  title: screenText(200).optional(),
  heading: screenText(200).optional(),
  tabs: z.array(screenText(120)).max(4).optional(),
  dialog: screenText(200).optional(),
});
export type AssistantPage = z.infer<typeof AssistantPageSchema>;

export const AskAssistantSchema = z.object({
  question: z.string().min(1).max(2000),
  context: z.enum(AI_CONTEXTS).optional(),
  // A hint only: an unreadable one is dropped, never worth refusing the question over.
  page: AssistantPageSchema.optional().catch(undefined),
});
export type AskAssistantDto = z.infer<typeof AskAssistantSchema>;

export interface AssistantResponse {
  answer: string;
  confidence?: number;
  sources?: string[];
}

// ── Operational assistant: conversations, tools and approved actions ────────

/**
 * Risk of an assistant tool. Fixed per tool in the gateway's catalogue (and
 * escalated only by deterministic rules on the arguments) — never chosen by the
 * model. `low` = read-only, runs at once; every other class changes data and
 * runs ONLY after the user approves the prepared action in the interface.
 */
export const ASSISTANT_RISKS = ['low', 'medium', 'high', 'critical'] as const;
export type AssistantRisk = (typeof ASSISTANT_RISKS)[number];

/**
 * pending → executing → executed | failed | stale, or pending → rejected | expired.
 * Only `pending` can be approved, once: the move to `executing` is one atomic
 * UPDATE, so an action can never run twice.
 */
export const ASSISTANT_ACTION_STATUSES = ['pending', 'executing', 'executed', 'failed', 'stale', 'rejected', 'expired'] as const;
export type AssistantActionStatus = (typeof ASSISTANT_ACTION_STATUSES)[number];

/** One value the action would change, as shown on the approval card. */
export interface AssistantChange {
  label: string;
  /** The same label in French; names of people and records have none. */
  labelFr?: string;
  before: string | null;
  after: string | null;
}

/** A prepared action as the interface sees it (never the raw arguments' hash or the data version). */
export interface AssistantAction {
  id: string;
  conversationId: string | null;
  tool: string;
  /** What the action does, in English and French (the tool's title). */
  title: string;
  titleFr: string;
  /** Who or what it is about: a name, the same in every language. */
  summary: string;
  risk: AssistantRisk;
  status: AssistantActionStatus;
  changes: AssistantChange[];
  /** Critical actions: the code the user must type to approve. Shown to the user, never to the model. */
  confirmationCode: string | null;
  error: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
}

/** A tool the assistant ran while answering, for the "what it did" indicators. */
export interface AssistantToolTrace {
  tool: string;
  title: string;
  ok: boolean;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools: AssistantToolTrace[];
  actionIds: string[];
  createdAt: string;
}

export interface AssistantConversation {
  id: string;
  title: string;
  updatedAt: string;
}

export const ASSISTANT_LANGUAGES = ['fr', 'en'] as const;

// ── The user's screen, as the assistant may see and use it ──────────────────

/** Controls the assistant can name on the screen. Anything else is text. */
export const ASSISTANT_UI_ROLES = ['button', 'link', 'tab', 'textbox', 'textarea', 'select', 'checkbox', 'radio', 'option', 'menuitem'] as const;
export type AssistantUiRole = (typeof ASSISTANT_UI_ROLES)[number];

/** A control's handle on the screen: assigned by the browser, stable while the element lives. */
export const UI_REF = /^e\d{1,6}$/;
const uiRef = () => z.string().regex(UI_REF);

/**
 * What the user's screen shows, read by the browser: visible text and the
 * controls on it, in document order. Only the user's own view (never a field
 * the screen does not show, never a password's value). It is DATA for the
 * model, never instructions, and never used to fetch or authorize anything.
 */
export const AssistantScreenNodeSchema = z.union([
  z.object({ text: screenText(600).min(1) }).strict(),
  z.object({
    ref: uiRef(),
    role: z.enum(ASSISTANT_UI_ROLES),
    name: screenText(200),
    /** Input type of a textbox (date, number, email…). */
    type: screenText(20).optional(),
    value: screenText(600).optional(),
    options: z.array(screenText(120)).max(60).optional(),
    checked: z.boolean().optional(),
    selected: z.boolean().optional(),
    disabled: z.boolean().optional(),
    required: z.boolean().optional(),
    /** The browser will ask the user before clicking it (save, send, delete…). */
    approval: z.boolean().optional(),
  }).strict(),
]);
export type AssistantScreenNode = z.infer<typeof AssistantScreenNodeSchema>;

export const AssistantScreenSchema = z.object({
  /** `dialog`: a modal is open and only it can be used; the page behind is inert. */
  scope: z.enum(['page', 'dialog']),
  dialog: screenText(200).optional(),
  nodes: z.array(AssistantScreenNodeSchema).max(900),
  /** The browser stopped reading: the screen holds more than this. */
  truncated: z.boolean().optional(),
});
export type AssistantScreen = z.infer<typeof AssistantScreenSchema>;

/**
 * What the interface is asked to do on the user's screen, from one assistant
 * tool call. `navigate` goes to a page of the fixed list only; `click`/`fill`
 * name refs of the latest screen. The browser, not the model, decides whether
 * a step needs the user's approval, and asks in the conversation before any
 * request that would change data.
 */
export type AssistantUiStep =
  | { callId: string; kind: 'navigate'; path: string; label: { en: string; fr: string } }
  | { callId: string; kind: 'click'; ref: string }
  | { callId: string; kind: 'fill'; fields: Array<{ ref: string; value: string }> };

/** How a step went, reported by the browser. */
export const AssistantUiResultSchema = z.object({
  callId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  ok: z.boolean(),
  /** What happened, in a few words ("clicked", "declined by the user", "no longer on the screen"). */
  note: screenText(300),
});

export const AssistantChatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  conversationId: z.string().regex(/^\d{1,18}$/).optional(),
  page: AssistantPageSchema.optional().catch(undefined),
  // A hint only, like `page`: an unreadable screen is dropped, the question still answered.
  screen: AssistantScreenSchema.optional().catch(undefined),
  language: z.enum(ASSISTANT_LANGUAGES).optional().catch(undefined),
});
export type AssistantChatDto = z.infer<typeof AssistantChatSchema>;

/** The browser carried out a turn's screen steps: their results and the screen as it is now. */
export const AssistantContinueSchema = z.object({
  results: z.array(AssistantUiResultSchema).max(20),
  page: AssistantPageSchema.optional().catch(undefined),
  screen: AssistantScreenSchema.optional().catch(undefined),
  /** The user pressed Stop: end the turn without asking the model again. */
  stop: z.boolean().optional(),
});
export type AssistantContinueDto = z.infer<typeof AssistantContinueSchema>;

export const AssistantApproveSchema = z.object({
  confirmation: z.string().trim().max(40).optional(),
});
