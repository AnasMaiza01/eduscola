import { z } from 'zod';

/**
 * The Event Envelope — the ONE standard shape every message on the backbone
 * must have, whether it travels in-process (memory transport) or over NATS.
 *
 * Envelope enforcement (validating this schema on publish AND on consume) is a
 * Phase-1 platform guarantee: nothing malformed can enter the backbone.
 */
export const EventEnvelopeSchema = z.object({
  /** Unique message id — used for idempotent (at-least-once) consumers. */
  id: z.string().uuid(),

  /** Logical type: "<plugin>.<aggregate>.<event>" e.g. "test-ping.ping.requested". */
  type: z
    .string()
    .regex(/^[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9-]+$/, 'type must be "<plugin>.<aggregate>.<event>"'),

  /** Major schema version of the payload. Additive evolution; bump on breaking change. */
  version: z.number().int().positive(),

  /** Tenant the message belongs to. Every message is tenant-scoped. */
  tenantId: z.string().min(1),

  /** The plugin (or "core") that emitted the message. */
  source: z.string().min(1),

  /** Correlation id threads a whole causal chain across plugins for tracing. */
  correlationId: z.string().min(1),

  /** The message id that directly caused this one (null for a root event). */
  causationId: z.string().uuid().nullable(),

  /** ISO-8601 emission time. */
  timestamp: z.string().datetime(),

  /**
   * Academic year the message is about, when it was raised inside a year-scoped
   * request. Optional: events stored in the outbox before this field existed,
   * and work with no year (cron, public routes), carry none. NOTE this schema is
   * not `.passthrough()` - a field that is missing here is silently stripped on consume.
   */
  academicYearId: z.string().min(1).optional(),

  /** Business payload. Plugins validate their own payload shapes on top of this. */
  payload: z.record(z.unknown()),
});

export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;

/** Request envelope for synchronous request/reply over the backbone. */
export const RequestEnvelopeSchema = z.object({
  id: z.string().uuid(),
  operation: z.string().min(1),
  version: z.number().int().positive(),
  tenantId: z.string().min(1),
  source: z.string().min(1),
  correlationId: z.string().min(1),
  timestamp: z.string().datetime(),
  /** Academic year the request is scoped to (see EventEnvelopeSchema). */
  academicYearId: z.string().min(1).optional(),
  payload: z.record(z.unknown()),
});
export type RequestEnvelope = z.infer<typeof RequestEnvelopeSchema>;

/** Response envelope — either an ok payload or a typed error. */
export const ResponseEnvelopeSchema = z.object({
  id: z.string().uuid(),
  correlationId: z.string().min(1),
  ok: z.boolean(),
  payload: z.record(z.unknown()).optional(),
  error: z
    .object({ code: z.string(), message: z.string() })
    .optional(),
});
export type ResponseEnvelope = z.infer<typeof ResponseEnvelopeSchema>;
