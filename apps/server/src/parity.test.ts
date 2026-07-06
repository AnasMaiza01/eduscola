import { InMemoryTransport, NatsTransport, loadDotenv } from '@eduscola/core';
import {
  MessageTransport,
  EventEnvelope,
  RequestEnvelope,
  eventSubjectFromType,
  eventSubscriptionSubject,
  rpcSubject,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';

/* eslint-disable no-console */

/**
 * Transport parity harness. Runs the SAME scenario against InMemoryTransport and
 * the real NatsTransport and asserts identical OBSERVABLE behaviour:
 *   - an event published to a subject is delivered once to a matching subscriber
 *   - request/reply returns the responder's payload
 *   - request/reply to a missing responder fails (ok=false)
 *
 * Parity here means semantic equivalence (same messages, same results) — NOT
 * identical latency or error strings. Both transports are eventually-consistent
 * for events, so the scenario waits on the observed effect.
 */
interface Outcome {
  eventReceived: string[];
  rpcOk: boolean;
  rpcEcho: unknown;
  missingResponderOk: boolean;
}

const nowIso = () => new Date().toISOString();

async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
}

async function runScenario(t: MessageTransport): Promise<Outcome> {
  await t.start();
  const eventReceived: string[] = [];

  await t.subscribe(eventSubscriptionSubject('demo.thing.happened', 1), async (env) => {
    eventReceived.push(String((env.payload as { value: unknown }).value));
  });
  await t.respond(rpcSubject('*', 'demo', 'echo', 1), async (req) => ({
    id: uuid(),
    correlationId: req.correlationId,
    ok: true,
    payload: { echo: (req.payload as { value: unknown }).value },
  }));

  // Give the (async) subscriptions/consumers a moment to bind before publishing.
  await new Promise((r) => setTimeout(r, 150));

  const event: EventEnvelope = {
    id: uuid(),
    type: 'demo.thing.happened',
    version: 1,
    tenantId: 'acme',
    source: 'parity',
    correlationId: uuid(),
    causationId: null,
    timestamp: nowIso(),
    payload: { value: 'hello' },
  };
  await t.publish(eventSubjectFromType('acme', 'demo.thing.happened', 1), event);

  const req: RequestEnvelope = {
    id: uuid(),
    operation: 'echo',
    version: 1,
    tenantId: 'acme',
    source: 'parity',
    correlationId: uuid(),
    timestamp: nowIso(),
    payload: { value: 42 },
  };
  const res = await t.request(rpcSubject('acme', 'demo', 'echo', 1), req, 1500);
  const res2 = await t.request(
    rpcSubject('acme', 'demo', 'missing', 1),
    { ...req, id: uuid(), operation: 'missing' },
    800,
  );

  await waitFor(() => eventReceived.length === 1);
  await t.close();

  return {
    eventReceived,
    rpcOk: res.ok,
    rpcEcho: res.payload?.echo,
    missingResponderOk: res2.ok,
  };
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const natsUrl = process.env.NATS_URL ?? 'nats://localhost:4222';

  console.log('▶ scenario on InMemoryTransport');
  const mem = await runScenario(new InMemoryTransport());
  console.log('  ', JSON.stringify(mem));

  console.log('▶ scenario on NatsTransport (real broker + JetStream)');
  const nats = await runScenario(new NatsTransport(natsUrl));
  console.log('  ', JSON.stringify(nats));

  const checks: [string, boolean][] = [
    ['event delivered exactly once', mem.eventReceived.length === 1 && nats.eventReceived.length === 1],
    ['event payload identical', JSON.stringify(mem.eventReceived) === JSON.stringify(nats.eventReceived)],
    ['request/reply ok on both', mem.rpcOk === true && nats.rpcOk === true],
    ['request/reply echo identical', JSON.stringify(mem.rpcEcho) === JSON.stringify(nats.rpcEcho)],
    ['missing-responder fails on both', mem.missingResponderOk === false && nats.missingResponderOk === false],
    ['full observable outcome identical', JSON.stringify(mem) === JSON.stringify(nats)],
  ];

  console.log('\n─ parity assertions ' + '─'.repeat(50));
  let allPass = true;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? '✓' : '✗'} ${label}`);
    allPass = allPass && ok;
  }
  console.log(`\n${allPass ? '✅ TRANSPORT PARITY VERIFIED (in-memory ≡ NATS)' : '❌ PARITY MISMATCH'}\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
