import { AiUsage } from '@eduscola/contracts';

/** USD per million tokens. */
interface Rates {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Prompts longer than this many tokens are billed at `longMultiplier` times every rate. */
  longPromptOver?: number;
  longMultiplier?: number;
}

/**
 * List prices used to ESTIMATE spend for the monthly cap. They are an estimate,
 * not an invoice: the provider's bill is the truth. Claude Haiku 5.5 figures are
 * from Anthropic's pricing page (checked 2026-11-19): $0.10 in / $0.50 out,
 * cache read $0.01, 5-minute cache write $0.125, and 5x all of them for a
 * request whose prompt exceeds 100,000 tokens. Mistral figures are from the
 * model cards on docs.mistral.ai (checked 2026-11-19): Ministral 8B $0.15 in /
 * $0.15 out, Mistral Small 4 $0.15 / $0.60; Mistral Large $0.50 / $1.50 is from
 * mistral.ai/pricing. `open-mistral-nemo` was retired on 2026-07-31 and the API
 * now serves it with Ministral 8B, so it is priced as such. Mistral models are
 * matched by family, so a dated id or a `-latest` alias finds its price; an
 * unlisted Mistral model is priced as Large. Override any of them with
 * AI_PRICE_INPUT_PER_MTOK / AI_PRICE_OUTPUT_PER_MTOK when prices change.
 */
const RATES: Record<string, Rates> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, longPromptOver: 100_000, longMultiplier: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  mock: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
/** Unknown model: assume a mid-priced one so an unpriced model cannot run uncapped. */
const FALLBACK: Rates = { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 };
const mistral = (input: number, output: number): Rates => ({ input, output, cacheRead: 0, cacheWrite: 0 });
/** First matching family wins. */
const MISTRAL_FAMILIES: Array<[RegExp, Rates]> = [
  [/^(ministral-8b|open-mistral-nemo|mistral-nemo)/, mistral(0.15, 0.15)],
  [/^(mistral|magistral)-small/, mistral(0.15, 0.6)],
  [/^mistral-large/, mistral(0.5, 1.5)],
];
const MISTRAL_UNLISTED = mistral(0.5, 1.5);

function mistralRates(model: string): Rates {
  return MISTRAL_FAMILIES.find(([family]) => family.test(model))?.[1] ?? MISTRAL_UNLISTED;
}

function envRate(name: string): number | null {
  const raw = (process.env[name] ?? '').trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Estimated cost of one call in micro-dollars (1e-6 USD), rounded up. */
export function estimateCostMicroUsd(provider: string, model: string, usage: AiUsage): number {
  const base = RATES[model] ?? (provider === 'mistral' ? mistralRates(model) : FALLBACK);
  const rates: Rates = {
    ...base,
    input: envRate('AI_PRICE_INPUT_PER_MTOK') ?? base.input,
    output: envRate('AI_PRICE_OUTPUT_PER_MTOK') ?? base.output,
  };
  const promptTokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const multiplier = rates.longPromptOver !== undefined && promptTokens > rates.longPromptOver ? (rates.longMultiplier ?? 1) : 1;
  // tokens x (USD / 1e6 tokens) x 1e6 micro-USD/USD = tokens x rate.
  const micro =
    usage.inputTokens * rates.input +
    usage.outputTokens * rates.output +
    usage.cacheReadTokens * rates.cacheRead +
    usage.cacheWriteTokens * rates.cacheWrite;
  return Math.ceil(micro * multiplier);
}
