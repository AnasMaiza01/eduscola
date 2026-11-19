import { Injectable, OnModuleInit } from '@nestjs/common';
import { AI_FEATURES, AiCompleteRpcStatus, AiError, AiFeature, RequestEnvelope, ResponseEnvelope } from '@eduscola/contracts';
import { EventBus, LoggerService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { AiService } from './ai.service';

/** The gateway's control-plane calls arrive with this pseudo-tenant: the platform itself. */
const PLATFORM_TENANT = 'platform';

/**
 * AI over the bus, for the DB-free gateway (plugins use `ctx.ai` instead).
 *
 *   core.aiStatus({})                                     → { configured, provider, model }
 *   core.aiComplete({ feature, system, prompt, userId? }) → { status, text }
 *
 * The school is the envelope's tenant — the one whose token reached the gateway —
 * never a value from the payload; the `platform` pseudo-tenant is the backoffice
 * (logged with no tenant, not capped here). `aiComplete` reports configuration
 * and budget states as a `status` instead of an error, so the caller branches on
 * a value rather than matching a message.
 */
@Injectable()
export class AiRpc implements OnModuleInit {
  private readonly log;

  constructor(
    private readonly bus: EventBus,
    private readonly ai: AiService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('ai-rpc');
  }

  async onModuleInit(): Promise<void> {
    await this.bus.respond('core', 'aiStatus', 1, (req) =>
      this.handle(req, async () => {
        const active = this.ai.activeProvider();
        return { configured: active !== null, provider: active?.name ?? null, model: active?.model ?? null };
      }),
    );
    await this.bus.respond('core', 'aiComplete', 1, (req) =>
      this.handle(req, async (p) => {
        const feature = String(p.feature ?? '') as AiFeature;
        if (!AI_FEATURES.includes(feature)) throw new Error('unknown AI feature');
        const system = typeof p.system === 'string' ? p.system : '';
        const prompt = typeof p.prompt === 'string' ? p.prompt : '';
        if (!system || !prompt) throw new Error('system and prompt are required');
        const tenantId = req.tenantId === PLATFORM_TENANT ? null : req.tenantId;
        try {
          const res = await this.ai.complete(tenantId, {
            feature,
            system,
            prompt,
            userId: typeof p.userId === 'string' ? p.userId : null,
            maxTokens: typeof p.maxTokens === 'number' ? p.maxTokens : undefined,
          });
          return { status: 'ok' satisfies AiCompleteRpcStatus, text: res.text };
        } catch (err) {
          const code = err instanceof AiError ? err.code : 'provider_error';
          const status: AiCompleteRpcStatus = code === 'not_configured' || code === 'cap_exceeded' ? code : 'error';
          return { status, text: '', code };
        }
      }),
    );
    this.log.info('ai RPC responders registered', { operations: 2 });
  }

  private async handle(
    req: RequestEnvelope,
    fn: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>,
  ): Promise<ResponseEnvelope> {
    try {
      return { id: uuid(), correlationId: req.correlationId, ok: true, payload: await fn(req.payload) };
    } catch (err) {
      return { id: uuid(), correlationId: req.correlationId, ok: false, error: { code: 'AI_ERROR', message: (err as Error).message } };
    }
  }
}
