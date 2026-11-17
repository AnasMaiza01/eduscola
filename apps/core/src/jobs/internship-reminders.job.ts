import { randomUUID } from 'crypto';
import type { EventBus } from '@eduscola/bus';
import type { ControlPlaneRepo } from '../control-plane/control-plane.repo';

/**
 * The internships module's daily journal reminder, driven from core (the
 * platform has no cron service: like the outbox relay and the tenant purge, it is
 * a timer started by the process that hosts core).
 *
 * One bus request PER TENANT, each carrying that tenant both in the envelope
 * (the plugin's database context) and in the payload — the plugin refuses a job
 * whose two disagree, so a job can never act on another school. Only tenants with
 * the plugin ENABLED get one; the plugin itself honours the school's settings
 * (journal on, reminder on) and a per-day ledger, so ticking every hour sends at
 * most one reminder per stage per day.
 *
 * INTERNSHIP_REMINDER_INTERVAL_MS: tick period (default 1 h; 0 turns it off).
 */
export class InternshipReminderJob {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly bus: EventBus,
    private readonly repo: ControlPlaneRepo,
  ) {}

  /** One pass. `only` restricts it to some tenants (tests must never touch other schools). */
  async runOnce(opts: { today?: string; only?: string[] } = {}): Promise<Array<{ tenantId: string; reminded: number; error?: string }>> {
    const today = opts.today ?? new Date().toISOString().slice(0, 10);
    const out: Array<{ tenantId: string; reminded: number; error?: string }> = [];
    for (const tenant of await this.repo.listTenants()) {
      if (opts.only && !opts.only.includes(tenant.id)) continue;
      const installed = await this.repo.getPluginInstallation(tenant.id, 'internships').catch(() => null);
      if (installed?.status !== 'enabled') continue;
      const res = await this.bus.request({
        targetPlugin: 'internships', operation: 'pfe.journal.remind', version: 1, tenantId: tenant.id,
        source: 'core-scheduler', correlationId: randomUUID(), payload: { tenantId: tenant.id, today },
      });
      out.push(res.ok
        ? { tenantId: tenant.id, reminded: Number((res.payload as { reminded?: unknown })?.reminded ?? 0) }
        : { tenantId: tenant.id, reminded: 0, error: res.error?.message ?? 'failed' });
    }
    return out;
  }

  start(): void {
    const raw = process.env.INTERNSHIP_REMINDER_INTERVAL_MS;
    const every = raw === undefined || raw === '' ? 3_600_000 : Number(raw);
    if (!Number.isFinite(every) || every <= 0) return;
    const tick = () => void this.runOnce().catch(() => undefined);
    this.timer = setInterval(tick, Math.max(60_000, every));
    this.timer.unref?.();
    setTimeout(tick, 30_000).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
