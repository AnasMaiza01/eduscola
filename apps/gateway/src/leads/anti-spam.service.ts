import { BadRequestException, Injectable } from '@nestjs/common';
import { LeadAntiSpamDto, LEAD_MIN_FILL_MS } from '@eduscola/contracts';
import { clientIp } from '../client-ip';

/**
 * Anti-spam for the PUBLIC marketing forms (cahier des charges §6 "protection
 * anti-spam"). Defence in depth, cheapest check first:
 *
 *   1. Honeypot     — a field hidden from humans that bots fill in. Free, and it
 *                     stops the bulk of naive form-spam.
 *   2. Timing       — a form completed in under LEAD_MIN_FILL_MS was not read.
 *   3. Per-IP quota — even a bot that clears 1 and 2 cannot flood the pipeline.
 *   4. Turnstile    — Cloudflare's privacy-friendly CAPTCHA, verified server-side.
 *
 * ONLY step 4 is optional, and deliberately so: a CAPTCHA whose keys are not
 * configured must not break the contact form, or a missing env var silently
 * costs Neivos every inbound lead. So 1–3 are ALWAYS on (they need no
 * configuration), and Turnstile activates the moment TURNSTILE_SECRET_KEY is set.
 * `TURNSTILE_REQUIRED=true` additionally refuses submissions that carry no token,
 * which is the correct posture once the widget is confirmed working in prod.
 *
 * The quota is in-memory, therefore per-instance — same trade-off as
 * RateLimitMiddleware. Behind several gateways, put a shared limiter at the edge.
 */

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

type Window = { count: number; resetAt: number };

@Injectable()
export class AntiSpamService {
  private readonly hits = new Map<string, Window>();
  private lastSweep = 0;

  private num(env: string | undefined, def: number): number {
    const n = Number(env);
    return Number.isFinite(n) && n > 0 ? n : def;
  }

  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, w] of this.hits) if (w.resetAt <= now) this.hits.delete(k);
  }

  /**
   * Generic fixed-window counter. `key` namespaces the bucket, so the lead forms
   * and the password-reset endpoint cannot exhaust each other's budget.
   * Returns true when the caller is OVER the limit.
   */
  throttle(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now();
    this.sweep(now);
    const w = this.hits.get(key);
    if (!w || w.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMs });
      return false;
    }
    w.count += 1;
    return w.count > limit;
  }

  /**
   * Per-IP quota for the public lead forms. Default 5 submissions per hour — far
   * above any genuine prospect (who sends one) and far below anything worth
   * spamming.
   */
  private overQuota(ip: string): boolean {
    return this.throttle(
      `leads:${ip}`,
      this.num(process.env.LEADS_RATE_LIMIT, 5),
      this.num(process.env.LEADS_RATE_WINDOW_MS, 3_600_000),
    );
  }

  /** Whether server-side CAPTCHA verification is configured. */
  get turnstileConfigured(): boolean {
    return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
  }

  /**
   * Verify one public form submission. Throws BadRequestException when it should
   * not be stored.
   *
   * NOTE ON THE RESPONSE: rejections answer 400 with a deliberately vague
   * message rather than silently pretending to succeed. Silently accepting-and-
   * discarding hides more from a bot, but it also hides the failure from US —
   * a legitimate visitor tripped by an over-eager rule would get a cheerful
   * "message sent" and never be contacted, which is a far worse failure for a
   * lead-capture form than telling a bot it was blocked.
   */
  async verify(input: LeadAntiSpamDto, req: unknown): Promise<void> {
    // 1. Honeypot — any content at all means a machine filled a field no human
    //    can see.
    if (input.website && input.website.trim() !== '') {
      throw new BadRequestException('Submission rejected.');
    }

    // 2. Timing. Absent elapsedMs is tolerated (an older client, or JS that
    //    failed to stamp it) — this is a heuristic, not an authorisation check.
    if (input.elapsedMs !== undefined && input.elapsedMs < LEAD_MIN_FILL_MS) {
      throw new BadRequestException('Submission rejected — please take a moment to complete the form.');
    }

    // 3. Per-IP quota.
    const ip = clientIp(req as never, 'unknown');
    if (this.overQuota(ip)) {
      throw new BadRequestException('Too many submissions from this address. Please try again later.');
    }

    // 4. Turnstile, when configured.
    const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
    if (!secret) return;
    const token = input.turnstileToken?.trim();
    if (!token) {
      if (process.env.TURNSTILE_REQUIRED === 'true') {
        throw new BadRequestException('Captcha verification is required.');
      }
      return;
    }
    const ok = await this.verifyTurnstile(secret, token, ip);
    if (!ok) throw new BadRequestException('Captcha verification failed. Please try again.');
  }

  /**
   * Call Cloudflare's siteverify. A NETWORK failure is treated as a PASS: if
   * Cloudflare is unreachable, refusing every lead would turn their outage into
   * our outage. The other three layers still apply, so this fails open only on
   * the optional layer.
   */
  private async verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
    try {
      const body = new URLSearchParams({ secret, response: token });
      if (ip && ip !== 'unknown') body.set('remoteip', ip);
      const res = await fetch(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return true; // provider error, not a visitor error
      const json = (await res.json()) as { success?: boolean };
      return json.success === true;
    } catch {
      return true;
    }
  }
}
