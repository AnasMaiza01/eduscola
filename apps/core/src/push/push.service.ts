import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventBus, LoggerService } from '@eduscola/bus';
import {
  eventSubscriptionSubject,
  describeUserAgent,
  NOTIFICATION_CREATED_EVENT,
  PushDevice,
  PushPayload,
  PushSubscriptionSchema,
  RequestEnvelope,
  ResponseEnvelope,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { ControlPlaneRepo } from '../control-plane/control-plane.repo';
import { sendPushMessage, VapidKeys, vapidKeysAreValid } from './webpush';

/** Give up on a device after this many consecutive transient failures. */
const MAX_FAILURES = 8;
/** Notifications written in one burst (a broadcast, a class roster) are delivered together. */
const BATCH_WINDOW_MS = 1500;

/**
 * Web push for the installable app.
 *
 * WHAT TRIGGERS A PUSH: nothing new. The notifications plugin already writes a
 * row for every in-app notification (announcements, results, exams, payments,
 * attendance, internship steps…) and now announces each one on the bus; this
 * service turns the announcement into a push to that person's devices IN THAT
 * SCHOOL. No business workflow lives here.
 *
 * WHAT A PUSH SAYS: the school's name and "you have a new notification", with
 * the page to open. Never the notification's own title or text — see PushPayload.
 *
 * OFF BY DEFAULT: without a valid VAPID key pair in the environment the service
 * answers `enabled: false`, stores nothing and sends nothing, and the app hides
 * the switch. Keys: `node scripts/generate-vapid-keys.mjs`.
 */
@Injectable()
export class PushService implements OnModuleInit {
  private readonly log;
  private readonly keys: VapidKeys | null;
  /** tenantId → (email → link) waiting for the batch timer. */
  private readonly pending = new Map<string, Map<string, string | null>>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly bus: EventBus,
    private readonly repo: ControlPlaneRepo,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('push');
    const publicKey = (process.env.VAPID_PUBLIC_KEY ?? '').trim();
    const privateKey = (process.env.VAPID_PRIVATE_KEY ?? '').trim();
    const subject = (process.env.VAPID_SUBJECT ?? '').trim();
    if (!publicKey && !privateKey) {
      this.keys = null;
    } else if (!vapidKeysAreValid({ publicKey, privateKey }) || !/^(mailto:|https:\/\/)/.test(subject)) {
      // A half-configured sender would accept subscriptions it can never deliver to.
      this.log.error('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT are set but invalid — web push stays disabled');
      this.keys = null;
    } else {
      this.keys = { publicKey, privateKey, subject };
    }
  }

  get enabled(): boolean {
    return this.keys !== null;
  }

  async onModuleInit(): Promise<void> {
    const respond = (op: string, fn: (p: Record<string, unknown>) => Promise<Record<string, unknown>>) =>
      this.bus.respond('core', op, 1, async (req: RequestEnvelope): Promise<ResponseEnvelope> => {
        try {
          return { id: uuid(), correlationId: req.correlationId, ok: true, payload: await fn(req.payload ?? {}) };
        } catch (err) {
          return { id: uuid(), correlationId: req.correlationId, ok: false, error: { code: 'PUSH_RPC_ERROR', message: (err as Error).message } };
        }
      });

    await respond('pushConfig', async () => ({ enabled: this.enabled, publicKey: this.keys?.publicKey ?? null }));

    await respond('pushSubscribe', async (p) => {
      if (!this.keys) throw new Error('push notifications are not enabled on this platform');
      const { tenantId, userId } = await this.member(p);
      const parsed = PushSubscriptionSchema.safeParse(p.subscription);
      if (!parsed.success) throw new Error('invalid push subscription');
      await this.repo.savePushSubscription({
        tenantId,
        userId,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        label: describeUserAgent(typeof p.userAgent === 'string' ? p.userAgent : ''),
      });
      return { ok: true };
    });

    await respond('pushUnsubscribe', async (p) => {
      const { tenantId, userId } = await this.member(p);
      const removed = await this.repo.deletePushSubscription(tenantId, userId, {
        endpoint: typeof p.endpoint === 'string' ? p.endpoint : undefined,
        id: typeof p.id === 'string' ? p.id : undefined,
      });
      return { removed };
    });

    await respond('pushDevices', async (p) => {
      const { tenantId, userId } = await this.member(p);
      const rows = await this.repo.listPushSubscriptions(tenantId, userId);
      const current = typeof p.endpoint === 'string' ? p.endpoint : null;
      const devices: Array<PushDevice & { current: boolean }> = rows.map((r) => ({
        id: r.id,
        label: r.label,
        createdAt: r.created_at.toISOString(),
        lastSuccessAt: r.last_success_at ? r.last_success_at.toISOString() : null,
        current: current !== null && r.endpoint === current,
      }));
      return { devices };
    });

    // "Send me a test": the caller's own devices only.
    await respond('pushTest', async (p) => {
      if (!this.keys) throw new Error('push notifications are not enabled on this platform');
      const { tenantId, userId, email } = await this.member(p);
      void userId;
      return { sent: await this.deliver(tenantId, new Map([[email, '/dashboard']]), 'test') };
    });

    await this.bus.subscribe(eventSubscriptionSubject(NOTIFICATION_CREATED_EVENT, 1), async (env) => {
      if (!this.keys) return;
      const p = env.payload as { userEmail?: unknown; link?: unknown };
      const email = String(p?.userEmail ?? '').trim().toLowerCase();
      if (!email || !env.tenantId) return;
      const link = typeof p.link === 'string' && p.link.startsWith('/') && !p.link.startsWith('//') ? p.link : null;
      let forTenant = this.pending.get(env.tenantId);
      if (!forTenant) this.pending.set(env.tenantId, (forTenant = new Map()));
      // Two notifications for one person in the same burst → one push, to the notification list.
      forTenant.set(email, forTenant.has(email) ? null : link);
      this.timer ??= setTimeout(() => void this.flush(), BATCH_WINDOW_MS);
    });
  }

  /**
   * The (school, member) an RPC acts for. Both come from the gateway, which read
   * them from the verified session — and are checked again here against the
   * membership table, so a subscription can only ever be written or read for a
   * person who really belongs to that school.
   */
  private async member(p: Record<string, unknown>): Promise<{ tenantId: string; userId: string; email: string }> {
    const tenantId = String(p.tenantId ?? '');
    const userId = String(p.userId ?? '');
    const user = tenantId && userId ? await this.repo.getUserForTenant(userId, tenantId) : null;
    if (!user) throw new Error('not a member of this school');
    return { tenantId, userId, email: String(user.email).toLowerCase() };
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const batches = [...this.pending.entries()];
    this.pending.clear();
    for (const [tenantId, recipients] of batches) {
      try {
        await this.deliver(tenantId, recipients, 'notification');
      } catch (err) {
        this.log.error('push delivery failed', { tenantId, error: (err as Error).message });
      }
    }
  }

  /** Push to every device of these members of ONE school. Returns how many were accepted. */
  private async deliver(tenantId: string, recipients: Map<string, string | null>, tag: string): Promise<number> {
    const keys = this.keys;
    if (!keys || recipients.size === 0) return 0;
    const tenant = await this.repo.getTenant(tenantId);
    if (!tenant) return 0;
    const targets = await this.repo.pushTargets(tenantId, [...recipients.keys()]);
    if (targets.length === 0) return 0;
    // One link per person would need the e-mail on each row; a burst is nearly
    // always one event with one link, so use it when it is unanimous.
    const links = new Set(recipients.values());
    const url = links.size === 1 ? ([...links][0] ?? '/dashboard') : '/dashboard';
    // No `body`: the app words the generic sentence in the device's own language.
    const payload: PushPayload = { title: tenant.name, url, tag };

    let sent = 0;
    const queue = [...targets];
    const worker = async (): Promise<void> => {
      for (let t = queue.shift(); t; t = queue.shift()) {
        const { outcome } = await sendPushMessage(t, payload, keys);
        if (outcome === 'sent') {
          sent++;
          await this.repo.markPushDelivered(t.id);
        } else if (outcome === 'gone' || (await this.repo.markPushFailed(t.id)) >= MAX_FAILURES) {
          await this.repo.dropPushSubscription(t.id);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
    this.log.info('push delivered', { tenantId, devices: targets.length, sent });
    return sent;
  }
}
