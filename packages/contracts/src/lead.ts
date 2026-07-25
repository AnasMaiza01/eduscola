import { z } from 'zod';
import { ISO_COUNTRY_CODES, ORG_TYPES } from './registration';

/**
 * LEADS — the platform's own commercial pipeline (cahier des charges §6 "Formulaire
 * de contact" + §6 "Formulaire de demande de démonstration").
 *
 * WHY THIS IS NOT THE `contact` PLUGIN
 * ------------------------------------
 * The `contact` plugin is a TENANT feature: a school's own visitors write to that
 * school, and the inquiry lands in `t_<tenant>.contact__inquiry`. The EduScola
 * marketing site is a different thing entirely — its visitors are prospective
 * CUSTOMERS writing to Neivos, and there is no tenant to file them under. That
 * mismatch is exactly why POST /contact answered 400 in production: with the site
 * served from the apex there is no subdomain to resolve and PUBLIC_TENANT_CODE was
 * unset, so `resolvePublicTenant` refused, and every lead the marketing site ever
 * collected was dropped on the floor.
 *
 * So leads live in the CONTROL PLANE (`leads`), like tenants and users: one central
 * pipeline owned by the platform, readable by the Super Admin backoffice, with no
 * tenant in the picture at all.
 *
 * Two kinds share the table because they share 90% of their columns and the whole
 * point is a single pipeline:
 *   - `contact` — the short "get in touch" form.
 *   - `demo`    — the 10-field qualification form behind "Demander une démonstration".
 * The qualification answers that only apply to a demo request live in the `details`
 * JSONB rather than a dozen almost-always-null columns.
 *
 * Everything here is PUBLIC, UNAUTHENTICATED input, so every string is length-capped
 * and every enum is closed. See also LeadAntiSpamSchema below.
 */

export const LEAD_KINDS = ['contact', 'demo'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];

/** Commercial pipeline stages. `new` is the only status the public form can set. */
export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * The modules a prospect can tick on the demo form ("Modules recherchés").
 * Stable KEYS, not labels: the marketing site renders its own (translatable)
 * wording and the labels have already changed once. Mirrors the 15 module cards
 * on the landing page — 14 in production plus `alumni`, which is on the roadmap
 * and is deliberately still selectable so demand for it is measurable.
 */
export const LEAD_MODULE_KEYS = [
  'dashboard',
  'analytics',
  'student-records',
  'courses-programs',
  'planning',
  'assessment',
  'finance',
  'documents',
  'e-learning',
  'competency',
  'quality',
  'educational-intelligence',
  'internships',
  'alumni',
  'administration',
] as const;
export type LeadModuleKey = (typeof LEAD_MODULE_KEYS)[number];

/** "Période souhaitée" — when the prospect wants to be live. */
export const LEAD_TIMEFRAMES = ['immediate', 'under_3_months', '3_to_6_months', 'over_6_months', 'undecided'] as const;
export type LeadTimeframe = (typeof LEAD_TIMEFRAMES)[number];

/** Length caps for untrusted public input. Generous for humans, hostile to payloads. */
const SHORT = 200;
const LONG = 5000;

const shortText = z.string().trim().min(1).max(SHORT);
const optionalShort = z.string().trim().max(SHORT).optional();

/**
 * Marketing attribution. Captured from the URL the visitor LANDED on (not the one
 * they submit from — see `readUtm` on the web side), so a lead can be traced back
 * to the campaign that produced it. All optional: most visitors arrive with none.
 */
export const UtmSchema = z.object({
  source: optionalShort,
  medium: optionalShort,
  campaign: optionalShort,
  term: optionalShort,
  content: optionalShort,
});
export type UtmDto = z.infer<typeof UtmSchema>;

/**
 * Anti-spam envelope. These fields are VALIDATED and then DISCARDED — none of them
 * is ever stored on the lead.
 *
 *  - `website` is a honeypot: a field hidden from humans by CSS and skipped by
 *    tab order. A real visitor never fills it; naive bots fill every input they
 *    find. Non-empty → silently rejected.
 *  - `elapsedMs` is how long the form was on screen before submission. A human
 *    cannot read, understand and complete a 10-field qualification form in under
 *    a couple of seconds; a script submits instantly.
 *  - `turnstileToken` is the Cloudflare Turnstile response, verified server-side
 *    when TURNSTILE_SECRET_KEY is configured. Optional so the forms keep working
 *    (on honeypot + timing alone) in dev, in the e2e suites, and anywhere the key
 *    is not set — a CAPTCHA that breaks the form when misconfigured is worse than
 *    no CAPTCHA.
 */
export const LeadAntiSpamSchema = z.object({
  website: z.string().max(SHORT).optional(),
  elapsedMs: z.number().int().nonnegative().max(86_400_000).optional(),
  turnstileToken: z.string().max(4096).optional(),
});
export type LeadAntiSpamDto = z.infer<typeof LeadAntiSpamSchema>;

/** Minimum time on screen (ms) before a submission is plausibly human. */
export const LEAD_MIN_FILL_MS = 2500;

export const CreateLeadSchema = LeadAntiSpamSchema.extend({
  kind: z.enum(LEAD_KINDS).default('contact'),

  // --- who is writing (both kinds) -----------------------------------------
  name: shortText,
  email: z.string().trim().toLowerCase().email().max(SHORT),
  phone: optionalShort,
  /** "Nom de l'établissement" on the demo form, "Organization" on the contact form. */
  organization: optionalShort,
  /** "Role" on the contact form — the field the old form silently stored in `phone`. */
  jobTitle: optionalShort,
  country: z
    .string()
    .trim()
    .toUpperCase()
    .refine((c) => ISO_COUNTRY_CODES.includes(c), 'country must be an ISO 3166-1 alpha-2 code')
    .optional(),
  /** Free text: the contact message, or the demo form's "commentaire complémentaire". */
  message: z.string().trim().max(LONG).optional(),

  // --- demo qualification (kind: 'demo') -----------------------------------
  orgType: z.enum(ORG_TYPES).optional(),
  studentCount: z.number().int().nonnegative().max(10_000_000).optional(),
  siteCount: z.number().int().nonnegative().max(10_000).optional(),
  currentSystem: optionalShort,
  modules: z.array(z.enum(LEAD_MODULE_KEYS)).max(LEAD_MODULE_KEYS.length).optional(),
  migrationNeeded: z.boolean().optional(),
  timeframe: z.enum(LEAD_TIMEFRAMES).optional(),

  // --- context -------------------------------------------------------------
  utm: UtmSchema.optional(),
  /** Root-relative path the form was submitted from (never a full URL — no open data). */
  pageUrl: z.string().max(SHORT).regex(/^\/[^\s]*$/, 'pageUrl must be root-relative').optional(),
  /**
   * Privacy-notice acceptance. `literal(true).optional()`, exactly like the
   * registration consents: omitting it is allowed (older clients, the e2e
   * suites), but an explicit `false` is a 400 — a refusal must never be recorded
   * as an acceptance. Timestamped SERVER-side, never from the client clock.
   */
  consent: z.literal(true).optional(),
})
  /**
   * A `contact` lead with no message is a blank enquiry — nothing for the sales
   * team to act on. A `demo` lead's substance is its qualification answers, so
   * the comment stays genuinely optional there.
   */
  .refine((v) => v.kind !== 'contact' || (v.message?.length ?? 0) > 0, {
    message: 'message is required',
    path: ['message'],
  });
export type CreateLeadDto = z.infer<typeof CreateLeadSchema>;

/** Backoffice triage: move a lead along the pipeline / annotate it. */
export const UpdateLeadSchema = z
  .object({
    status: z.enum(LEAD_STATUSES).optional(),
    notes: z.string().trim().max(LONG).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateLeadDto = z.infer<typeof UpdateLeadSchema>;

/** The demo-qualification answers, as stored in `leads.details`. */
export interface LeadDetails {
  orgType?: string;
  studentCount?: number;
  siteCount?: number;
  currentSystem?: string;
  modules?: string[];
  migrationNeeded?: boolean;
  timeframe?: string;
}

export interface LeadResponse {
  id: string;
  kind: LeadKind;
  name: string;
  email: string;
  phone: string | null;
  organization: string | null;
  jobTitle: string | null;
  country: string | null;
  message: string | null;
  details: LeadDetails;
  utm: UtmDto;
  pageUrl: string | null;
  status: LeadStatus;
  notes: string | null;
  consentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListLeadsResult {
  leads: LeadResponse[];
  total: number;
}
