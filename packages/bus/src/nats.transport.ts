import {
  MessageTransport,
  Subscription,
  EventHandler,
  RequestHandler,
  EventEnvelope,
  RequestEnvelope,
  ResponseEnvelope,
  EVENTS_STREAM_SUBJECT,
} from '@eduscola/contracts';
import {
  connect,
  JSONCodec,
  NatsConnection,
  JetStreamClient,
  JetStreamSubscription,
  consumerOpts,
  createInbox,
  StorageType,
  Subscription as NatsSub,
} from 'nats';
import { v4 as uuid } from 'uuid';

const EVENTS_STREAM = 'ESC_EVENTS';

/**
 * Production transport over NATS.
 *
 *   Events (esc.evt.>) → JetStream: durable stream + explicit-ack push consumers,
 *                        giving at-least-once delivery and replay.
 *   RPC    (esc.rpc.>) → core NATS request/reply (synchronous; not persisted).
 *
 * The publish/subscribe/request/respond surface is byte-identical to
 * InMemoryTransport — plugin code cannot tell them apart, which is exactly what
 * makes a plugin a drop-in future microservice. Both are eventually-consistent
 * for events; consumers are idempotent because delivery is at-least-once.
 */
export class NatsTransport implements MessageTransport {
  private nc: NatsConnection | null = null;
  private js: JetStreamClient | null = null;
  private readonly codec = JSONCodec();
  private readonly coreSubs: NatsSub[] = [];
  private readonly jsSubs: JetStreamSubscription[] = [];

  constructor(private readonly url: string) {}

  async start(): Promise<void> {
    this.nc = await connect({ servers: this.url });
    const jsm = await this.nc.jetstreamManager();
    try {
      await jsm.streams.add({
        name: EVENTS_STREAM,
        subjects: [EVENTS_STREAM_SUBJECT],
        storage: StorageType.File,
      });
    } catch {
      // Stream already exists — ensure it covers our subject space.
      await jsm.streams.update(EVENTS_STREAM, { subjects: [EVENTS_STREAM_SUBJECT] } as never);
    }
    this.js = this.nc.jetstream();
  }

  private conn(): NatsConnection {
    if (!this.nc) throw new Error('NatsTransport not started');
    return this.nc;
  }

  async publish(subject: string, envelope: EventEnvelope): Promise<void> {
    if (!this.js) throw new Error('NatsTransport not started');
    await this.js.publish(subject, this.codec.encode(envelope));
  }

  async subscribe(pattern: string, handler: EventHandler): Promise<Subscription> {
    if (!this.js) throw new Error('NatsTransport not started');
    // Ephemeral push consumer, explicit ack, deliver only NEW messages — matching
    // core pub/sub semantics (a subscriber sees messages published after it binds).
    const opts = consumerOpts();
    opts.deliverNew();
    opts.ackExplicit();
    opts.manualAck();
    opts.deliverTo(createInbox());
    const sub = await this.js.subscribe(pattern, opts);
    this.jsSubs.push(sub);
    (async () => {
      for await (const m of sub) {
        try {
          await handler(this.codec.decode(m.data) as EventEnvelope);
          m.ack();
        } catch (err) {
          // Leave un-acked → JetStream redelivers (at-least-once).
          // eslint-disable-next-line no-console
          console.error(`[nats] handler error on ${pattern}:`, err);
        }
      }
    })();
    return { subject: pattern, unsubscribe: async () => sub.unsubscribe() };
  }

  async request(subject: string, request: RequestEnvelope, timeoutMs = 5000): Promise<ResponseEnvelope> {
    try {
      const msg = await this.conn().request(subject, this.codec.encode(request), { timeout: timeoutMs });
      return this.codec.decode(msg.data) as ResponseEnvelope;
    } catch (err) {
      return {
        id: uuid(),
        correlationId: request.correlationId,
        ok: false,
        error: { code: 'REQUEST_FAILED', message: (err as Error).message },
      };
    }
  }

  async respond(subject: string, handler: RequestHandler): Promise<Subscription> {
    const sub = this.conn().subscribe(subject);
    this.coreSubs.push(sub);
    (async () => {
      for await (const msg of sub) {
        const response = await handler(this.codec.decode(msg.data) as RequestEnvelope);
        msg.respond(this.codec.encode(response));
      }
    })();
    return { subject, unsubscribe: async () => sub.unsubscribe() };
  }

  async close(): Promise<void> {
    for (const s of this.jsSubs) s.unsubscribe();
    for (const s of this.coreSubs) s.unsubscribe();
    await this.nc?.drain();
    this.nc = null;
    this.js = null;
  }
}
