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
