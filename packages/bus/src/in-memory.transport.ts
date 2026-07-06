import {
  MessageTransport,
  Subscription,
  EventHandler,
  RequestHandler,
  EventEnvelope,
  RequestEnvelope,
  ResponseEnvelope,
  subjectMatches,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';

interface EventSub {
  pattern: string;
  handler: EventHandler;
}
interface RpcSub {
  pattern: string;
  handler: RequestHandler;
}

/**
 * In-process transport with NATS-identical semantics (wildcard subjects, pub/sub,
 * request/reply). It is the default while the platform is one modular-monolith
 * process and the test harness for everything. Swapping in NatsTransport changes
 * nothing about how plugins publish/subscribe/request — that parity is the whole
 * point of the transport port.
 */
export class InMemoryTransport implements MessageTransport {
  private events: EventSub[] = [];
  private rpcs: RpcSub[] = [];

  async start(): Promise<void> {}
  async close(): Promise<void> {
    this.events = [];
    this.rpcs = [];
  }

  async publish(subject: string, envelope: EventEnvelope): Promise<void> {
    const matched = this.events.filter((s) => subjectMatches(s.pattern, subject));
    // ASYNCHRONOUS delivery — publish returns before handlers run, exactly like a
    // real broker. This keeps in-memory and NATS behaviour identical: both are
    // eventually-consistent, so tests must wait on observable effects rather than
    // assume synchronous delivery. At-least-once; one failure never blocks others.
    for (const sub of matched) {
      setImmediate(() => {
        sub.handler(envelope).catch((err) => {
          // eslint-disable-next-line no-console
          console.error(`[in-memory] handler error on ${subject}:`, err);
        });
      });
    }
  }

  async subscribe(pattern: string, handler: EventHandler): Promise<Subscription> {
    const sub: EventSub = { pattern, handler };
    this.events.push(sub);
    return {
      subject: pattern,
      unsubscribe: async () => {
        this.events = this.events.filter((s) => s !== sub);
      },
    };
  }

  async request(subject: string, request: RequestEnvelope): Promise<ResponseEnvelope> {
    const responder = this.rpcs.find((r) => subjectMatches(r.pattern, subject));
    if (!responder) {
      return {
        id: uuid(),
        correlationId: request.correlationId,
        ok: false,
        error: { code: 'NO_RESPONDER', message: `No responder for ${subject}` },
      };
    }
    return responder.handler(request);
  }

  async respond(subject: string, handler: RequestHandler): Promise<Subscription> {
    const sub: RpcSub = { pattern: subject, handler };
    this.rpcs.push(sub);
    return {
      subject,
      unsubscribe: async () => {
        this.rpcs = this.rpcs.filter((r) => r !== sub);
      },
    };
  }
}
