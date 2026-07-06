/**
 * Subject naming — the addressing scheme for the backbone. Identical whether the
 * transport is in-memory or NATS, so extraction to a service never changes how
 * plugins address each other.
 *
 *   Events : esc.evt.<tenant>.<plugin>.<aggregate>.<event>.v<major>
 *   RPC    : esc.rpc.<tenant>.<plugin>.<operation>.v<major>
 *
 * The `evt` / `rpc` segment separates the two planes so a single JetStream
 * stream can capture ALL events (`esc.evt.>`) for durability/replay while
 * request/reply stays on core NATS (`esc.rpc.>`) — RPC has no business being
 * persisted in a stream. Tenant sits high so a transport can route/isolate per
 * tenant without parsing payloads.
 *
 * Plugins never build these strings — they deal in logical event *types*
 * (`<plugin>.<aggregate>.<event>`) and RPC *operations*. The platform maps
 * those to wire subjects here.
 */
export const SUBJECT_PREFIX = 'esc';
export const EVENT_PLANE = 'evt';
export const RPC_PLANE = 'rpc';

/** Full event subject for a concrete tenant (used on publish). */
export function eventSubjectFromType(tenantId: string, type: string, version: number): string {
  return `${SUBJECT_PREFIX}.${EVENT_PLANE}.${tenantId}.${type}.v${version}`;
}

export function eventSubject(
  tenantId: string,
  plugin: string,
  aggregate: string,
  event: string,
  version: number,
): string {
  return eventSubjectFromType(tenantId, `${plugin}.${aggregate}.${event}`, version);
}

/** Subscription subject for an event type across ALL tenants (wildcard tenant). */
export function eventSubscriptionSubject(type: string, version: number): string {
  return `${SUBJECT_PREFIX}.${EVENT_PLANE}.*.${type}.v${version}`;
}

/** Subject space of the JetStream events stream. */
export const EVENTS_STREAM_SUBJECT = `${SUBJECT_PREFIX}.${EVENT_PLANE}.>`;

export function rpcSubject(
  tenantId: string,
  plugin: string,
  operation: string,
  version: number,
): string {
  return `${SUBJECT_PREFIX}.${RPC_PLANE}.${tenantId}.${plugin}.${operation}.v${version}`;
}

/**
 * NATS-style wildcard matcher (`*` = one token, `>` = tail). The in-memory
 * transport uses this so subscription semantics match NATS exactly.
 */
export function subjectMatches(pattern: string, subject: string): boolean {
  const p = pattern.split('.');
  const s = subject.split('.');
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '>') return true;
    if (i >= s.length) return false;
    if (p[i] === '*') continue;
    if (p[i] !== s[i]) return false;
  }
  return p.length === s.length;
}
