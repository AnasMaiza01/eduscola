/**
 * Vendor-neutral AI contract. Features never call a vendor SDK: a plugin uses
 * `ctx.ai` (PluginExecutionContext), the gateway uses the `core.aiComplete` RPC.
 * Core owns the provider, the API key, the per-tenant usage log and the monthly
 * cap, so every AI call in the platform is metered in one place.
 */

/** What a call is for. Stored on every usage row; the import feature has its own cap. */
export const AI_FEATURES = ['assistant', 'admin-assistant', 'data-import', 'document-fill', 'internship-progress', 'internship-company'] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  /** Prompt-cache tokens (0 for providers without prompt caching). */
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

interface AiBaseRequest {
  feature: AiFeature;
  /** Role and guardrails. Fixed text belongs here: it is what prompt caching reuses. */
  system: string;
  /** The data and the question. */
  prompt: string;
  /** Upper bound for the answer, thinking included. */
  maxTokens?: number;
  /** Who triggered the call, for the usage log. Never sent to the provider. */
  userId?: string | null;
  /** Mark the system prompt (and tool schema) as cacheable across calls. */
  cacheSystem?: boolean;
}

/** Free-text answer. */
export type AiCompleteRequest = AiBaseRequest;

export interface AiCompleteResult {
  text: string;
  provider: string;
  model: string;
  usage: AiUsage;
}

/**
 * Structured answer: the model must call `tool` exactly once and its input is
 * the result. `inputSchema` is a JSON Schema object with `additionalProperties:
 * false` and every property listed in `required` (the strict-tool subset), so
 * the provider guarantees the shape instead of the caller parsing free text.
 */
export interface AiExtractRequest extends AiBaseRequest {
  tool: {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
  };
}

export interface AiExtractResult {
  input: Record<string, unknown>;
  provider: string;
  model: string;
  usage: AiUsage;
}

export type AiErrorCode =
  /** No provider key on the server. */
  | 'not_configured'
  /** The tenant's monthly AI budget is spent. */
  | 'cap_exceeded'
  /** The provider declined the request (safety classifier). */
  | 'refused'
  /** The answer hit maxTokens before it was complete. */
  | 'truncated'
  /** A structured call came back without the tool call. */
  | 'no_tool_call'
  /** The structured answer does not match the tool's schema. */
  | 'invalid_output'
  | 'auth'
  | 'rate_limited'
  | 'timeout'
  | 'provider_error';

/**
 * The only error `ctx.ai` throws. `message` is safe to log and to show: it never
 * contains prompt or response text.
 */
export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

/** The AI surface handed to a plugin, already bound to the handler's tenant. */
export interface PluginAi {
  complete(req: AiCompleteRequest): Promise<AiCompleteResult>;
  extract(req: AiExtractRequest): Promise<AiExtractResult>;
}

/** `core.aiComplete` reply: a status the gateway can branch on without matching messages. */
export type AiCompleteRpcStatus = 'ok' | 'not_configured' | 'cap_exceeded' | 'error';
