import { Mistral } from '@mistralai/mistralai';

/**
 * LLM provider abstraction. Swap Mistral for Gemini (or any other) by
 * implementing this interface and changing `createLLMProvider()` — nothing else
 * in the plugin changes.
 */
export interface LLMProvider {
  /** `userPrompt` carries the data + question; `systemPrompt` carries the role
   *  and guardrails (sent as a system message so the model follows it strongly). */
  ask(userPrompt: string, systemPrompt: string, context?: string): Promise<string>;
}

/** Mistral-backed provider. Reads the key/model from the environment at call time. */
class MistralProvider implements LLMProvider {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async ask(userPrompt: string, systemPrompt: string): Promise<string> {
    // Deterministic hooks for tests (no network): echo the prompt / simulate failure.
    if (this.apiKey === 'test-mock') return `MOCK_ANSWER:\n${systemPrompt}\n${userPrompt}`;
    if (this.apiKey === 'test-invalid') throw new Error('Mistral request failed: invalid API key');

    const client = new Mistral({ apiKey: this.apiKey });
    const res = await client.chat.complete({
      model: this.model,
      // temperature 0.2: keep answers grounded in the provided data, not creative.
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });
    const content = res.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content.trim();
    // A content chunk is a string, a text chunk, or a non-text chunk (image,
    // reference). Narrow on the `text` property rather than casting: the SDK's
    // union genuinely includes chunks that carry no text, and those contribute
    // nothing to an answer.
    if (Array.isArray(content)) {
      return content
        .map((c) => (typeof c === 'string' ? c : 'text' in c && typeof c.text === 'string' ? c.text : ''))
        .join('')
        .trim();
    }
    return 'I could not generate an answer.';
  }
}

/** Fallback when no API key is configured — returns a helpful message, never throws. */
class UnconfiguredProvider implements LLMProvider {
  async ask(_userPrompt: string, _systemPrompt: string): Promise<string> {
    return "The AI assistant isn't configured yet. An administrator needs to set MISTRAL_API_KEY on the server to enable it.";
  }
}

export function createLLMProvider(): LLMProvider {
  const apiKey = (process.env.MISTRAL_API_KEY ?? '').trim();
  const model = (process.env.MISTRAL_MODEL ?? '').trim() || 'mistral-small-latest';
  if (!apiKey) return new UnconfiguredProvider();
  return new MistralProvider(apiKey, model);
}
