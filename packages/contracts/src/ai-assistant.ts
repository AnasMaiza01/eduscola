import { z } from 'zod';

/**
 * AI Assistant contracts. A natural-language question, optionally scoped to a
 * data context; the plugin fetches the relevant data over the bus, builds a
 * prompt, and asks the platform's language model. Enterprise-gated (@Feature('ai')).
 */

export const AI_CONTEXTS = ['general', 'students', 'teachers', 'classes', 'grades', 'attendance', 'payments'] as const;
export type AiContext = (typeof AI_CONTEXTS)[number];

export const AskAssistantSchema = z.object({
  question: z.string().min(1).max(2000),
  context: z.enum(AI_CONTEXTS).optional(),
});
export type AskAssistantDto = z.infer<typeof AskAssistantSchema>;

export interface AssistantResponse {
  answer: string;
  confidence?: number;
  sources?: string[];
}
