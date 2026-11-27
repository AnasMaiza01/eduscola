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

export const AssistantChatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  conversationId: z.string().regex(/^\d{1,18}$/).optional(),
  page: AssistantPageSchema.optional().catch(undefined),
  language: z.enum(ASSISTANT_LANGUAGES).optional().catch(undefined),
});
export type AssistantChatDto = z.infer<typeof AssistantChatSchema>;

export const AssistantApproveSchema = z.object({
  confirmation: z.string().trim().max(40).optional(),
});
