import { BadRequestException, Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { CreateLeadSchema, LeadResponse, LEAD_TIMEFRAMES } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { Public } from '../auth/public.decorator';
import { CoreClient } from '../core-client.service';
import { AntiSpamService } from './anti-spam.service';

/**
 * PUBLIC lead capture for the PLATFORM's marketing site — the contact form and
 * the demo-request form (cahier des charges §6).
 *
 * This is the endpoint that replaces the broken path. `POST /contact` routes to
 * the per-tenant `contact` plugin, which needs a tenant; served from the apex
 * there is none, so it answered 400 and every lead the marketing site collected
 * was lost. Leads belong to the platform, not to a tenant, so they go to the
 * control-plane `leads` table via core (see packages/contracts/src/lead.ts).
 *
 * Unauthenticated by design, therefore hardened: closed schemas with length caps
 * (CreateLeadSchema), honeypot + timing + per-IP quota + optional Turnstile
 * (AntiSpamService), and no reflection of stored content back to the caller.
 *
 * Both emails are BEST-EFFORT and are awaited only so their outcome can be
 * reported: a mail-provider outage must never lose a lead that is already
 * committed to the database.
 */
@Controller('leads')
@UseGuards(AuthGuard)
export class LeadsController {
  constructor(
    private readonly core: CoreClient,
    private readonly antiSpam: AntiSpamService,
  ) {}

  /** Where new-lead alerts go. Overridable so a test/staging box can't page sales. */
  private notifyAddress(): string {
    return (process.env.LEADS_NOTIFY_EMAIL ?? 'contact@neivos-group.com').trim();
  }

  @Public()
  @Post()
  async submit(@Body() body: unknown, @Req() req: unknown) {
    const parsed = CreateLeadSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid submission');
    const input = parsed.data;

    // Anti-spam BEFORE the write, so rejected traffic never reaches the DB.
    await this.antiSpam.verify(
      { website: input.website, elapsedMs: input.elapsedMs, turnstileToken: input.turnstileToken },
      req,
    );

    // The anti-spam envelope is validated and then dropped — none of it is
    // stored on the lead. The qualification answers collapse into `details`.
    const lead = await this.core.createLead({
      kind: input.kind,
      name: input.name,
      email: input.email,
      phone: input.phone ?? null,
      organization: input.organization ?? null,
      jobTitle: input.jobTitle ?? null,
      country: input.country ?? null,
      message: input.message ?? null,
      details: {
        ...(input.orgType !== undefined ? { orgType: input.orgType } : {}),
        ...(input.studentCount !== undefined ? { studentCount: input.studentCount } : {}),
        ...(input.siteCount !== undefined ? { siteCount: input.siteCount } : {}),
        ...(input.currentSystem !== undefined ? { currentSystem: input.currentSystem } : {}),
        ...(input.modules !== undefined ? { modules: input.modules } : {}),
        ...(input.migrationNeeded !== undefined ? { migrationNeeded: input.migrationNeeded } : {}),
        ...(input.timeframe !== undefined ? { timeframe: input.timeframe } : {}),
      },
      utm: input.utm ?? {},
      pageUrl: input.pageUrl ?? null,
      consent: input.consent === true,
    });

    const [confirmed, notified] = await Promise.all([
      this.sendConfirmation(lead).catch(() => false),
      this.sendNotification(lead).catch(() => false),
    ]);

    // Deliberately NOT the stored lead: a public caller gets an acknowledgement,
    // not a readback of what the platform recorded about them.
    return { received: true, kind: lead.kind, confirmationSent: confirmed, teamNotified: notified };
  }

  // --- emails ---------------------------------------------------------------

  /** Acknowledge to the prospect, in French (the site's default language). */
  private sendConfirmation(lead: LeadResponse): Promise<boolean> {
    const demo = lead.kind === 'demo';
    const subject = demo ? 'Votre demande de démonstration EduScola' : 'Nous avons bien reçu votre message – EduScola';
    const intro = demo
      ? 'Nous avons bien reçu votre demande de démonstration. Un membre de notre équipe vous contactera pour convenir d’un créneau et préparer une présentation adaptée à votre établissement.'
      : 'Nous avons bien reçu votre message. Un membre de notre équipe vous répondra dans les meilleurs délais.';
    const text =
      `Bonjour ${lead.name},\n\n${intro}\n\n` +
      `Récapitulatif de votre demande :\n${this.summaryLines(lead).join('\n')}\n\n` +
      `Cordialement,\nL’équipe EduScola – Neivos Groupe`;
    const html =
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">${demo ? 'Votre demande de démonstration' : 'Votre message a bien été reçu'}</h2>` +
      `<p>Bonjour <strong>${esc(lead.name)}</strong>,</p><p>${esc(intro)}</p>` +
      `<h3 style="font-size:14px;margin:20px 0 8px;color:#6b7280">Récapitulatif</h3>` +
      `<ul style="font-size:14px;padding-left:18px">${this.summaryLines(lead).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` +
      `<p style="color:#6b7280;font-size:13px">Cordialement,<br>L’équipe EduScola – Neivos Groupe</p></div>`;
    return this.core.sendMail({ to: lead.email, subject, text, html });
  }

  /** Alert the Neivos team. Reply-To is the prospect, so a reply just works. */
  private sendNotification(lead: LeadResponse): Promise<boolean> {
    const label = lead.kind === 'demo' ? 'Demande de démonstration' : 'Message de contact';
    const utm = Object.entries(lead.utm);
    const lines = [
      `${label} — ${lead.name}${lead.organization ? ` (${lead.organization})` : ''}`,
      '',
      `Email      : ${lead.email}`,
      `Téléphone  : ${lead.phone ?? '—'}`,
      `Fonction   : ${lead.jobTitle ?? '—'}`,
      `Pays       : ${lead.country ?? '—'}`,
      ...this.summaryLines(lead),
      '',
      `Message    : ${lead.message ?? '—'}`,
      '',
      utm.length ? `Attribution: ${utm.map(([k, v]) => `${k}=${v}`).join(' · ')}` : 'Attribution: (direct)',
      `Page       : ${lead.pageUrl ?? '—'}`,
      `Consentement RGPD : ${lead.consentAt ? `oui (${lead.consentAt})` : 'non renseigné'}`,
      `Reçu le    : ${lead.createdAt}`,
    ];
    return this.core.sendMail({
      to: this.notifyAddress(),
      subject: `[Lead] ${label} — ${lead.organization ?? lead.name}`,
      text: lines.join('\n'),
      html: `<pre style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px">${esc(lines.join('\n'))}</pre>`,
      replyTo: lead.email,
    });
  }

  /** The qualification answers, rendered once for both emails. */
  private summaryLines(lead: LeadResponse): string[] {
    if (lead.kind !== 'demo') {
      return [`Type       : message de contact`, ...(lead.organization ? [`Établissement : ${lead.organization}`] : [])];
    }
    const d = lead.details;
    return [
      `Établissement : ${lead.organization ?? '—'}${d.orgType ? ` (${d.orgType})` : ''}`,
      `Étudiants  : ${d.studentCount ?? '—'}`,
      `Sites      : ${d.siteCount ?? '—'}`,
      `Système actuel : ${d.currentSystem ?? '—'}`,
      `Modules    : ${d.modules?.length ? d.modules.join(', ') : '—'}`,
      `Migration  : ${d.migrationNeeded === undefined ? '—' : d.migrationNeeded ? 'oui' : 'non'}`,
      `Échéance   : ${TIMEFRAME_LABELS[d.timeframe as string] ?? d.timeframe ?? '—'}`,
    ];
  }
}

/** FR wording for the timeframe enum, for the two emails only. */
const TIMEFRAME_LABELS: Record<string, string> = {
  immediate: 'Immédiate',
  under_3_months: 'Moins de 3 mois',
  '3_to_6_months': '3 à 6 mois',
  over_6_months: 'Plus de 6 mois',
  undecided: 'Non déterminée',
};
// Keep the label map and the enum in step — a new timeframe with no label would
// silently fall back to its raw key in the sales notification.
for (const t of LEAD_TIMEFRAMES) if (!TIMEFRAME_LABELS[t]) TIMEFRAME_LABELS[t] = t;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
