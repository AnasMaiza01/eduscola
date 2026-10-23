import { Inject, Injectable } from '@nestjs/common';
import {
  MESSAGE_TRANSPORT,
  MessageTransport,
  EventEnvelope,
  EventEnvelopeSchema,
  RequestEnvelope,
  RequestEnvelopeSchema,
  ResponseEnvelope,
  Subscription,
  EventHandler,
  RequestHandler,
  eventSubjectFromType,
  rpcSubject,
  isYearId,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { LoggerService } from './logger.service';
import { RequestContextService } from './request-context.service';
import { recordBusMessage } from './metrics';

export interface PublishInput {
  type: string;
  version: number;
  tenantId: string;
  source: string;
  payload: Record<string, unknown>;
  correlationId?: string;
  causationId?: string | null;
  /** Academic year the event is about; defaults to the ambient request's (same tenant only). */
  academicYearId?: string;
}

export interface RequestInput {
  targetPlugin: string;
  operation: string;
  version: number;
  tenantId: string;
  source: string;
  payload: Record<string, unknown>;
  correlationId?: string;
  /** Academic year the request is scoped to; defaults to the ambient request's (same tenant only). */
  academicYearId?: string;
}

/**
 * The EventBus is the platform's guarded doorway to the backbone. It enforces
 * the envelope standard on BOTH publish and consume — nothing malformed can
 * enter or be dispatched — and it hides subject construction so plugins deal in
 * types/operations, not wire addresses.
 */
@Injectable()
export class EventBus {
  private readonly log;

  constructor(
    @Inject(MESSAGE_TRANSPORT) private readonly transport: MessageTransport,
    logger: LoggerService,
    private readonly context: RequestContextService,
  ) {
    this.log = logger.forComponent('event-bus');
  }

  /**
   * The academic year a message carries: the caller's explicit one, else the
   * ambient request's. The ambient year is only inherited for the SAME tenant -
   * a call made on behalf of another tenant (or 'platform') must not pick up
   * this request's year.
   */
  private yearFor(tenantId: string, explicit?: string, payload?: Record<string, unknown>): string | undefined {
    if (explicit) return explicit;
    // A payload that names its year ("academicYearId": "7" - what the list/create handlers
    // already take) is asking for THAT year's schema, whatever year the user is browsing:
    // it is how year-over-year code and `?academicYearId=` reach another year.
    const named = payload?.academicYearId;
    if (isYearId(named)) return named;
    const ambient = this.context.getOrNull();
    return ambient && ambient.tenantId === tenantId ? ambient.academicYearId : undefined;
  }

  /** Build + validate an event envelope (does not publish). Used by the outbox too. */
  buildEnvelope(input: PublishInput): { subject: string; envelope: EventEnvelope } {
    const academicYearId = this.yearFor(input.tenantId, input.academicYearId, input.payload);
    const envelope: EventEnvelope = {
      id: uuid(),
      type: input.type,
      version: input.version,
      tenantId: input.tenantId,
      source: input.source,
      correlationId: input.correlationId ?? uuid(),
      causationId: input.causationId ?? null,
      timestamp: new Date().toISOString(),
      ...(academicYearId ? { academicYearId } : {}),
      payload: input.payload,
    };
    EventEnvelopeSchema.parse(envelope); // enforcement — throws on malformed
    const subject = eventSubjectFromType(input.tenantId, input.type, input.version);
    return { subject, envelope };
  }

  async publish(input: PublishInput): Promise<EventEnvelope> {
    const { subject, envelope } = this.buildEnvelope(input);
    await this.transport.publish(subject, envelope);
    recordBusMessage('publish', envelope.tenantId);
    this.log.debug('event published', { type: envelope.type, subject, id: envelope.id });
    return envelope;
  }

  /** Publish a pre-built (e.g. outbox-stored) envelope. */
  async publishEnvelope(subject: string, envelope: EventEnvelope): Promise<void> {
    EventEnvelopeSchema.parse(envelope);
    await this.transport.publish(subject, envelope);
  }

  async subscribe(pattern: string, handler: EventHandler): Promise<Subscription> {
    return this.transport.subscribe(pattern, async (env) => {
      const parsed = EventEnvelopeSchema.safeParse(env);
      if (!parsed.success) {
        this.log.error('dropped malformed event on consume', { pattern });
        return;
      }
      await handler(parsed.data);
    });
  }

  async request(input: RequestInput): Promise<ResponseEnvelope> {
    const academicYearId = this.yearFor(input.tenantId, input.academicYearId, input.payload);
    const request: RequestEnvelope = {
      id: uuid(),
      operation: input.operation,
      version: input.version,
      tenantId: input.tenantId,
      source: input.source,
      correlationId: input.correlationId ?? uuid(),
      timestamp: new Date().toISOString(),
      ...(academicYearId ? { academicYearId } : {}),
      payload: input.payload,
    };
    RequestEnvelopeSchema.parse(request);
    recordBusMessage('request', input.tenantId);
    const subject = rpcSubject(input.tenantId, input.targetPlugin, input.operation, input.version);
    return this.transport.request(subject, request);
  }

  /** Serve an RPC operation for a plugin across all tenants (wildcard subject). */
  async respond(
    plugin: string,
    operation: string,
    version: number,
    handler: RequestHandler,
  ): Promise<Subscription> {
    const subject = rpcSubject('*', plugin, operation, version);
    return this.transport.respond(subject, handler);
  }
}
