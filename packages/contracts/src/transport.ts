import type { EventEnvelope, RequestEnvelope, ResponseEnvelope } from './event-envelope';

/**
 * MessageTransport — the PORT that decouples the whole system from any broker.
 *
 * Two adapters implement it:
 *   - InMemoryTransport : in-process, no broker (dev/test, and the default while
 *                         everything is one modular-monolith process)
 *   - NatsTransport     : NATS/JetStream (production, and the moment a plugin is
 *                         extracted into its own service)
 *
 * Because both events (fire-and-forget state propagation) AND request/reply
 * (synchronous queries) are first-class here, plugins never need a second
 * communication mechanism.
 */
export interface Subscription {
  readonly subject: string;
  unsubscribe(): Promise<void>;
}

export type EventHandler = (envelope: EventEnvelope) => Promise<void>;
export type RequestHandler = (request: RequestEnvelope) => Promise<ResponseEnvelope>;

export interface MessageTransport {
  /** Publish a validated event onto the backbone (state propagation). */
  publish(subject: string, envelope: EventEnvelope): Promise<void>;

  /** Subscribe to a subject pattern (supports `*` and `>` wildcards). */
  subscribe(pattern: string, handler: EventHandler): Promise<Subscription>;

  /** Synchronous request/reply — the sanctioned way to ask another plugin a question. */
  request(subject: string, request: RequestEnvelope, timeoutMs?: number): Promise<ResponseEnvelope>;

  /** Serve request/reply for a subject. */
  respond(subject: string, handler: RequestHandler): Promise<Subscription>;

  start(): Promise<void>;
  close(): Promise<void>;
}

export const MESSAGE_TRANSPORT = Symbol('MESSAGE_TRANSPORT');
