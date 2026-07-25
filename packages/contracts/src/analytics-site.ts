import { z } from 'zod';

/**
 * Site analytics and conversion tracking (cahier des charges §16).
 *
 * WHY FIRST-PARTY RATHER THAN PLAUSIBLE OR MATOMO
 * -----------------------------------------------
 * Three reasons, in order of weight:
 *
 *  1. **The cookie banner already made a promise.** The consent notice this
 *     platform ships says, in French, that no audience measurement is enabled
 *     without the visitor's agreement — and `analyticsAllowed()` is the gate
 *     that enforces it. A third-party script would have to be loaded, gated and
 *     audited against that promise anyway; collecting first-party means the gate
 *     is the only path there is.
 *  2. **The data stays where the rest of it is.** EduScola is sold to Tunisian
 *     institutions on the argument that their data is isolated and in-country.
 *     Shipping the marketing site's visitor stream to a third party — even a
 *     privacy-respecting one — undercuts that argument for no functional gain.
 *  3. **§16 asks for conversions, not pageviews.** Six of the nine required
 *     events are things only this application knows about (a demo form
 *     abandoned, a resource downloaded, a prospect's origin carried through to a
 *     lead). Those would need custom events in any external tool, at which point
 *     the tool is contributing a chart library.
 *
 * NO IP ADDRESS IS STORED, and no cookie is set: a visit is identified by a
 * random id held in sessionStorage for the length of the visit. Country comes
 * from the browser's own locale, not from geolocating an address.
 */

/** The nine events §16 requires, plus the page view every metric is built on. */
export const SITE_EVENTS = [
  /** Every public page view. Not in the §16 list, but "pages les plus consultées" needs it. */
  'page_view',
  /** «Clic sur "Demander une démonstration"». */
  'cta_demo',
  /** «Clic sur "Se connecter"». */
  'cta_login',
  /** «Envoi d'un formulaire». `meta.form` names which. */
  'form_submit',
  /** «Abandon d'un formulaire» — engaged with, then left without submitting. */
  'form_abandon',
  /** «Téléchargement d'une ressource». */
  'resource_download',
  /** «Lecture d'une vidéo». */
  'video_play',
  /** «Consultation des pages modules». `meta.module` names it when known. */
  'module_view',
] as const;
export type SiteEventName = (typeof SITE_EVENTS)[number];

const SHORT = 200;

/**
 * One recorded event. Everything is optional except the name, because a
 * collector that 400s is a collector that silently loses a conversion — and a
 * missing `referrer` must never cost us the form submission it accompanied.
 */
export const SiteEventSchema = z.object({
  event: z.enum(SITE_EVENTS),
  /** Root-relative path only — never a full URL, which can carry personal data. */
  path: z.string().max(SHORT).regex(/^\/[^\s?#]*$/, 'path must be root-relative').optional(),
  /** Referring ORIGIN only (scheme + host), never the full referring URL. */
  referrer: z.string().max(SHORT).optional(),
  /** «Origine du prospect» — the campaign this visit landed with. */
  utmSource: z.string().max(SHORT).optional(),
  utmMedium: z.string().max(SHORT).optional(),
  utmCampaign: z.string().max(SHORT).optional(),
  /** «Langue et pays du visiteur», from the browser locale — not from an IP lookup. */
  language: z.string().max(20).optional(),
  country: z.string().max(8).optional(),
  /** Random per-visit id from sessionStorage. Not a cookie, not stable across visits. */
  visitId: z.string().max(64).optional(),
  /** Small, closed extra context: which form, which module, which resource. */
  meta: z.record(z.string().max(60), z.string().max(SHORT)).optional(),
});
export type SiteEventDto = z.infer<typeof SiteEventSchema>;

/**
 * Events are POSTed in batches — one request per event would triple the request
 * count of a marketing page and lose the tail on unload.
 */
export const SiteEventBatchSchema = z.object({
  events: z.array(SiteEventSchema).min(1).max(30),
});
export type SiteEventBatchDto = z.infer<typeof SiteEventBatchSchema>;

/** Filter for the dashboard queries. */
export const AnalyticsQuerySchema = z.object({
  /** Inclusive ISO date (YYYY-MM-DD). Defaults to 30 days ago. */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Inclusive ISO date. Defaults to today. */
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type AnalyticsQueryDto = z.infer<typeof AnalyticsQuerySchema>;

/** The six-metric dashboard §16 asks for, in one response. */
export interface SiteAnalyticsSummary {
  from: string;
  to: string;
  /** 1. Nombre de visiteurs — distinct visit ids. */
  visitors: number;
  pageViews: number;
  /** 2. Sources d'acquisition. */
  sources: { source: string; visitors: number }[];
  /** 3. Demandes de démonstration — demo forms actually submitted. */
  demoRequests: number;
  contactRequests: number;
  /** 4. Taux de conversion — submissions ÷ visitors, as a percentage. */
  conversionRate: number;
  /** 5. Pages les plus consultées. */
  topPages: { path: string; views: number }[];
  /** 6. Campagnes performantes — utm_campaign ranked by conversions, not clicks. */
  campaigns: { campaign: string; visitors: number; conversions: number }[];
  /** Supporting detail: every event name with its count over the period. */
  events: { event: string; count: number }[];
  /** «Langue et pays du visiteur». */
  languages: { language: string; visitors: number }[];
  countries: { country: string; visitors: number }[];
  /** Funnel health: forms engaged with but never submitted. */
  formAbandonments: number;
}
