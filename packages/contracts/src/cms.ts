import { z } from 'zod';

/**
 * CMS — editorial administration of the PLATFORM's own marketing site
 * (cahier des charges §10, "Administration éditoriale du site").
 *
 * §10 requires Neivos to be able to change, without technical intervention:
 * texts and images, pages and content blocks, modules, partners and
 * testimonials, offers, articles and videos, contact details and calls to
 * action, and SEO metadata — with draft, preview, publish/unpublish, revision
 * history, role management and a media library.
 *
 * WHY THE CONTROL PLANE, AGAIN
 * ----------------------------
 * Same reasoning as `leads`: this is Neivos's own site, not any tenant's. The
 * per-tenant `blog` plugin manages a SCHOOL's articles inside `t_<tenant>`; it
 * has nothing to say about the pages of eduscola.com. So CMS documents live in
 * the control plane and are edited from the Super Admin backoffice.
 *
 * WHY ONE TABLE WITH A `kind`, NOT SIX TABLES
 * -------------------------------------------
 * Every kind of content here needs exactly the same machinery — draft/publish,
 * revisions, per-locale variants, SEO, an audit of who changed what. Six tables
 * would mean six copies of that machinery and six places to forget it. The
 * shape that differs between kinds is the payload, which lives in a `data`
 * JSONB validated per kind by the schemas below.
 *
 * WHY CONTENT IS OPTIONAL, ALWAYS
 * -------------------------------
 * The marketing pages ship with their copy in code and fall back to it whenever
 * the CMS has nothing published. An empty CMS therefore renders exactly the site
 * that exists today, and a CMS outage cannot blank the public site. Editing is
 * an override, never a dependency.
 */

/** What a CMS document describes. One `kind` per editable content type in §10. */
export const CMS_KINDS = [
  /** A whole marketing page's editable blocks, keyed by slug (`solution`, `offres`, …). */
  'page',
  /** One module card on /modules. */
  'module',
  /** A partner or reference institution. */
  'partner',
  /** A commercial offer on /offres. */
  'offer',
  /** A validated testimonial. §7: never publish one that has not been approved. */
  'testimonial',
  /** A resource: article, guide, case study or video. */
  'resource',
  /** Contact details and calls to action, as a single singleton document. */
  'settings',
] as const;
export type CmsKind = (typeof CMS_KINDS)[number];

/** §10: brouillon / publication / dépublication. */
export const CMS_STATUSES = ['draft', 'published'] as const;
export type CmsStatus = (typeof CMS_STATUSES)[number];

/**
 * §12: «Chaque langue devra disposer de contenus et de métadonnées SEO propres.»
 * A document is therefore identified by (kind, slug, locale) rather than by slug
 * alone — the French and Arabic versions of a page are separate documents with
 * separate SEO and separate publication states.
 */
export const CMS_LOCALES = ['fr', 'en', 'ar'] as const;
export type CmsLocale = (typeof CMS_LOCALES)[number];

/** Locales that read right-to-left. Drives `dir="rtl"` on the document. */
export const RTL_LOCALES: readonly CmsLocale[] = ['ar'];
export function isRtlLocale(locale: string): boolean {
  return (RTL_LOCALES as readonly string[]).includes(locale);
}

const SHORT = 300;
const LONG = 20_000;

/** Per-document SEO metadata (§15: unique title, meta description per page). */
export const CmsSeoSchema = z.object({
  title: z.string().trim().max(SHORT).optional(),
  description: z.string().trim().max(1000).optional(),
  /** Absolute or root-relative image for og:image. */
  image: z.string().trim().max(2000).optional(),
  /** Overrides the canonical URL when a page is reachable at several paths. */
  canonical: z.string().trim().max(2000).optional(),
  /** Set true to emit `noindex` for this document. */
  noindex: z.boolean().optional(),
});
export type CmsSeoDto = z.infer<typeof CmsSeoSchema>;

/**
 * The document payload. Deliberately a loose record of strings and lists rather
 * than a per-kind schema tree: the marketing pages evolve, and a rigid schema
 * here means every copy change is a migration. Values are length-capped, and
 * each page reads only the keys it knows — an unknown key is inert, not a crash.
 */
export const CmsDataSchema = z.record(
  z.string().max(120),
  z.union([
    z.string().max(LONG),
    z.boolean(),
    z.number(),
    z.array(z.string().max(LONG)).max(100),
    z.null(),
  ]),
);
export type CmsData = z.infer<typeof CmsDataSchema>;

export const CreateCmsDocumentSchema = z.object({
  kind: z.enum(CMS_KINDS),
  /** URL-ish identifier, unique per (kind, locale). */
  slug: z.string().trim().toLowerCase().min(1).max(120).regex(/^[a-z0-9][a-z0-9-]*$/, 'slug must be lowercase alphanumeric with dashes'),
  locale: z.enum(CMS_LOCALES).default('fr'),
  title: z.string().trim().min(1).max(SHORT),
  data: CmsDataSchema.default({}),
  seo: CmsSeoSchema.default({}),
  /** Ordering within a collection (modules, offers, partners…). */
  position: z.number().int().min(0).max(9999).default(0),
});
export type CreateCmsDocumentDto = z.infer<typeof CreateCmsDocumentSchema>;

export const UpdateCmsDocumentSchema = z
  .object({
    title: z.string().trim().min(1).max(SHORT).optional(),
    data: CmsDataSchema.optional(),
    seo: CmsSeoSchema.optional(),
    position: z.number().int().min(0).max(9999).optional(),
    /** Free-text note recorded on the revision, so history explains itself. */
    note: z.string().trim().max(500).optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'note' && v[k as keyof typeof v] !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateCmsDocumentDto = z.infer<typeof UpdateCmsDocumentSchema>;

export interface CmsDocument {
  id: string;
  kind: CmsKind;
  slug: string;
  locale: CmsLocale;
  title: string;
  data: CmsData;
  seo: CmsSeoDto;
  status: CmsStatus;
  position: number;
  /** Incremented on every save; the revision list keys off it. */
  version: number;
  publishedAt: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** §10: «historique des modifications». One row per save, newest first. */
export interface CmsRevision {
  id: string;
  documentId: string;
  version: number;
  title: string;
  data: CmsData;
  seo: CmsSeoDto;
  status: CmsStatus;
  note: string | null;
  authorEmail: string | null;
  createdAt: string;
}

/** §10: «bibliothèque de médias». */
export const CreateCmsMediaSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  /** Images only — the media library is not a general file host. */
  mimeType: z.string().trim().regex(/^image\/(png|jpeg|webp|gif|svg\+xml)$/, 'only PNG, JPEG, WebP, GIF and SVG images are accepted'),
  /** base64 data URI. Capped below; see CMS_MEDIA_MAX_BYTES. */
  dataUri: z.string().min(1).max(4_500_000),
  /** §15 requires alt text on images. Required here so it cannot be forgotten later. */
  alt: z.string().trim().min(1).max(SHORT),
});
export type CreateCmsMediaDto = z.infer<typeof CreateCmsMediaSchema>;

/** ~3 MB of raw bytes. base64 inflates by 4/3, hence the larger string cap above. */
export const CMS_MEDIA_MAX_BYTES = 3 * 1024 * 1024;

export interface CmsMedia {
  id: string;
  filename: string;
  mimeType: string;
  /** Only returned by the detail/list-with-data endpoints — lists omit it. */
  dataUri?: string;
  alt: string;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}

/**
 * Platform administration profiles (cahier des charges §9, "Profils
 * d'administration"). Until now the backoffice had exactly one dimension —
 * `is_super_admin`, on or off — which §9 explicitly does not describe.
 *
 * `super_admin` remains the unrestricted profile and is what `is_super_admin`
 * already grants; the other six narrow what a platform operator may do. The flag
 * is retained as the gate (a profile without `is_super_admin` reaches nothing),
 * so this is additive: every existing super admin keeps full access until a
 * profile is assigned.
 */
export const ADMIN_PROFILES = [
  'super_admin',
  'technique',
  'fonctionnel',
  'support',
  'commercial',
  'content',
  'direction',
] as const;
export type AdminProfile = (typeof ADMIN_PROFILES)[number];

/** What each profile may reach, as `/admin/*` capability keys. */
export const ADMIN_PROFILE_CAPABILITIES: Record<AdminProfile, readonly string[] | null> = {
  /** null = unrestricted. */
  super_admin: null,
  /** Environments, security and incidents. */
  technique: ['health', 'backups', 'audit', 'tenants:read', 'users:read'],
  /** Modules, institutions and users. */
  fonctionnel: ['tenants', 'users', 'stats', 'audit'],
  /** Consultation and ticket handling. */
  support: ['tenants:read', 'users:read', 'feedback', 'health'],
  /** Prospects, contracts and subscriptions. */
  commercial: ['leads', 'tenants:read', 'stats', 'analytics'],
  /** Pages, articles and resources — the §9 «Gestionnaire de contenu». */
  content: ['cms', 'analytics'],
  /** Dashboards and indicators. */
  direction: ['stats', 'analytics', 'tenants:read', 'health'],
};

/**
 * Whether a profile holds a capability. `null` capabilities mean unrestricted.
 * A `foo:read` grant satisfies a `foo:read` requirement but not `foo`; a plain
 * `foo` grant satisfies both — read access is implied by write access, the same
 * rule normalizeRolePermissions() enforces for tenant roles.
 */
export function adminProfileAllows(profile: AdminProfile | null | undefined, capability: string): boolean {
  // No profile recorded = the legacy unrestricted super admin. Non-breaking by
  // construction: every account that worked before this existed still works.
  if (!profile) return true;
  const caps = ADMIN_PROFILE_CAPABILITIES[profile];
  if (caps === null) return true;
  if (caps.includes(capability)) return true;
  const base = capability.split(':')[0];
  return capability.endsWith(':read') ? caps.includes(base) : false;
}
