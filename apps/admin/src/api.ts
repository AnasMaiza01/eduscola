/**
 * API client + session for the Super Admin backoffice.
 *
 * Talks to the gateway's /admin surface over HTTP only. Like the tenant web app,
 * this SPA deliberately does NOT import @eduscola/contracts — the response types
 * below mirror the contract shapes by hand (the server re-validates everything).
 */

// Same-origin '/api' by DEFAULT, on purpose. The backoffice must only ever talk
// to the LIVE gateway (127.0.0.1:4020 → the eduscola2_prod database), and it is
// served by a loopback-only nginx vhost that proxies /api there. The old
// default pointed at localhost:4010 — the DEV gateway on the `eduscola2`
// database — which silently showed stale data (feedback submitted on the live
// site never appeared here). `npm run dev:admin` proxies /api to 4020 too, see
// vite.config.ts. Do not reintroduce an absolute gateway URL as the default.
// A local installation may set window.__EDUSCOLA_CONFIG__.gatewayUrl; an empty
// value keeps this default.
function adminGatewayBase(): string {
  const runtime = typeof window !== 'undefined' ? window.__EDUSCOLA_CONFIG__?.gatewayUrl?.trim() : '';
  if (runtime === 'same-origin' && typeof window !== 'undefined') return window.location.origin;
  if (runtime) return runtime.replace(/\/$/, '');
  return (import.meta.env.VITE_GATEWAY_URL ?? '/api').replace(/\/$/, '');
}
const BASE = adminGatewayBase();
// A distinct storage key from the tenant app so both can be open in one browser.
const TOKEN_KEY = 'eduscola.admin.token';
const EMAIL_KEY = 'eduscola.admin.email';

export const SUBSCRIPTION_TIERS = ['starter', 'professional', 'enterprise'] as const;
export type SubscriptionTier = (typeof SUBSCRIPTION_TIERS)[number];

export interface TenantResponse {
  id: string;
  code: string;
  name: string;
  type: string | null;
  country: string | null;
  timezone: string;
  language: string | null;
  subscriptionTier: string;
  subscriptionStatus: string;
  isSuspended: boolean;
  /** Soft-delete lifecycle (0035): a deleted tenant's state wins over suspension. */
  status: 'active' | 'suspended' | 'deleted_pending' | 'deleted_expired';
  deletedAt: string | null;
  deleteExpiresAt: string | null;
  deletedBy: string | null;
  daysRemaining: number | null;
  userCount: number;
  createdAt: string;
  updatedAt: string | null;
  /** White-label logo (data: URI), or null until the tenant's Admin uploads one. */
  logoUrl: string | null;  /** Bytes the tenant's data occupies in the database (list + detail reads); null when unknown. */
  dbSizeBytes: number | null;
}
/** DELETE /admin/tenants/:id — the undo-window timestamps (spec shape). */
export interface DeleteTenantResult {
  id: string;
  deleted_at: string;
  delete_expires_at: string;
}
/** POST /admin/tenants/:id/restore — when the organization came back. */
export interface RestoreTenantResult {
  id: string;
  restored_at: string;
}
export interface ListTenantsResult {
  tenants: TenantResponse[];
  total: number;
  limit: number;
  offset: number;
}
export interface TenantUsageResponse {
  tenantId: string;
  userCount: number;
  studentCount: number;
  teacherCount: number;
  classCount: number;
  subscriptionTier: string;
  limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null };
}
export interface UserResponse {
  id: string;
  email: string;
  fullName: string | null;
  tenantId: string | null;
  tenantName: string | null;
  role: string | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  teamsStatus: string | null;
  isSuperAdmin: boolean;
  isSuspended: boolean;
  createdAt: string;
  updatedAt: string | null;
  /** Schools the account belongs to (the list columns show only the home one). */
  schoolCount?: number;
  /** Every school, home first — only on GET /admin/users/:id. */
  memberships?: UserMembership[];
}
export interface UserMembership {
  tenantId: string;
  tenantName: string;
  role: string | null;
  isHome: boolean;
  joinedAt: string;
}
export interface ListUsersResult {
  users: UserResponse[];
  total: number;
  limit: number;
  offset: number;
}
export interface ResetPasswordResponse {
  userId: string;
  email: string;
  temporaryPassword: string;
  emailed: boolean;
}
export type ServiceStatus = 'up' | 'down' | 'not_configured';
export interface SystemHealthResponse {
  status: 'ok' | 'degraded' | 'down';
  services: {
    gateway: ServiceStatus;
    core: ServiceStatus;
    database: ServiceStatus;
    nats: ServiceStatus;
    redis?: ServiceStatus;
  };
  checkedAt: string;
}
// --- off-site backup (mirrors packages/contracts/src/backup.ts) ---
export type BackupAction = 'test-connection' | 'backup' | 'refresh';
export interface BackupUsageMetric { used: number; projected: number; limit: number; percent: number }
export interface BackupSet {
  label: string;
  type: string;
  startedAt: string;
  finishedAt: string;
  durationSeconds: number;
  databaseBytes: number;
  repositoryBytes: number;
}
export interface BackupStatus {
  generatedAt: string;
  enabled: boolean;
  blockers: string[];
  archive: { mode: string; commandInstalled: boolean; lagSeconds: number | null; lastArchivedAt: string | null; lastFailedAt: string | null; waitingFiles: number } | null;
  wal: { bytes: number; queueBytes: number; queueMaxBytes: number; diskFreeBytes: number; diskTotalBytes: number } | null;
  walGapAt: string | null;
  repository: { ok: boolean; message?: string; checkedAt: string; reachedAt: string | null } | null;
  connectionTest: { ok: boolean; at: string; error: string | null } | null;
  lastBackup: BackupSet | null;
  lastFull: BackupSet | null;
  backups: BackupSet[];
  recovery: { earliest: string | null; latest: string | null };
  verify: { ok: boolean; at: string; label?: string; durationSeconds?: number; databases?: number; tenants: number; documents?: { count: number; bytes: number } | null; files?: { total: number; checked: number } | null; error: string | null } | null;
  rpo: { targetSeconds: number; currentSeconds: number | null; worst24hSeconds: number | null };
  rto: { targetSeconds: number; measuredSeconds: number | null };
  tenants: { total: number; covered: number; proven: number; missing: string[] } | null;
  files: {
    configured: boolean;
    checkedAt: string | null;
    lastCopyAt: string | null;
    count: number;
    error: string | null;
    intervalMinutes: number;
    sources: string[];
    bytes: number;
    storedBytes: number;
    snapshots: number;
    shrunk: { from: number; to: number; at: string } | null;
    uncovered: string[];
    unregistered: string[];
    stray: string[];
  };
  storedBytes: { database: number; files: number };
  usage: {
    source: 'cloudflare' | 'estimate';
    storage: BackupUsageMetric & { growthBytesPerDay: number | null };
    classA: BackupUsageMetric;
    classB: BackupUsageMetric;
    estimatedMonthlyCostUsd: number;
  } | null;
  errors: { at: string; source: string; message: string }[];
  alerts: { level: 'warning' | 'critical'; code: string; message: string }[];
}
export interface BackupOverviewResponse {
  status: BackupStatus | null;
  pending: BackupAction[];
}
export interface SystemStatsResponse {
  totalTenants: number;
  suspendedTenants: number;
  totalUsers: number;
  suspendedUsers: number;
  superAdmins: number;
  tenantsByTier: Record<string, number>;
}
export interface SuperAdminAuditEntry {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  tenantId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
}
export interface ListAuditResult {
  entries: SuperAdminAuditEntry[];
  total: number;
  limit: number;
  offset: number;
}

// --- session ---------------------------------------------------------------

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function getAdminEmail(): string | null {
  return localStorage.getItem(EMAIL_KEY);
}
export function isAuthed(): boolean {
  return Boolean(getToken());
}
function saveSession(token: string, email: string): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(EMAIL_KEY, email);
}
export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(EMAIL_KEY);
}

/** Decode a JWT payload (no verification — used only for the client-side gate). */
function decodeJwt(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1];
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const res = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string } & T;
  if (res.status === 401) {
    // Session gone/expired (backoffice tokens are short) — bounce to login.
    clearSession();
    if (!location.pathname.endsWith('/login')) location.assign('/login');
    throw new ApiError(401, data.message ?? 'Session expired');
  }
  if (!res.ok) {
    sendToMfaSetup(res.status, data.message);
    throw new ApiError(res.status, data.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

/**
 * When the platform requires MFA (ADMIN_REQUIRE_MFA) the gateway answers every
 * /admin call from an account without it with this 403. Security is the one page
 * that still works, so take the operator there rather than leaving every screen
 * on an unexplained error. Never from Security itself (it would loop).
 */
function sendToMfaSetup(status: number, message?: string): void {
  if (status !== 403 || !/requires MFA/i.test(message ?? '')) return;
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  if (!location.pathname.endsWith('/security')) location.assign(`${base}/security`);
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

/** GET /admin/me — the operator's administration profile (capabilities null = unrestricted). */
export interface AdminMeResponse {
  profile: string | null;
  capabilities: string[] | null;
  mfaEnabled: boolean;
}
export function adminMe(): Promise<AdminMeResponse> {
  return api.get<AdminMeResponse>('/admin/me');
}
/**
 * Mirror of adminProfileAllows (packages/contracts): a plain `foo` grant also
 * satisfies `foo:read`; a `foo:read` grant does not satisfy `foo`.
 */
export function profileAllows(capabilities: string[] | null, capability: string): boolean {
  if (capabilities === null) return true;
  if (capabilities.includes(capability)) return true;
  return capability.endsWith(':read') ? capabilities.includes(capability.split(':')[0]) : false;
}

/**
 * Download the audit log as CSV under the given filters. The file is built by
 * the gateway (same filters as the list); a download needs the bearer header, so
 * it goes through fetch + a blob rather than a plain link. Returns the number of
 * rows written and the number that matched, so the caller can say if it was cut.
 */
export async function downloadAuditCsv(params: URLSearchParams): Promise<{ rows: number; total: number }> {
  const token = getToken();
  const res = await fetch(`${BASE}/admin/audit/export?${params.toString()}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.status === 401) {
      clearSession();
      if (!location.pathname.endsWith('/login')) location.assign('/login');
    }
    sendToMfaSetup(res.status, data.message);
    throw new ApiError(res.status, data.message ?? `Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'audit-log.csv';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { rows: Number(res.headers.get('x-export-rows') ?? 0), total: Number(res.headers.get('x-export-total') ?? 0) };
}

// --- MFA for the signed-in super admin --------------------------------------
// The gateway's /auth/mfa/* endpoints are generic (any authenticated account);
// the backoffice just needs a client + UI for them. Shapes mirror the tenant
// web app's api.ts by hand (this SPA does not import the contracts package).

/** GET /auth/me — identity read straight from the verified JWT (incl. mfaEnabled claim). */
export interface AuthMeResponse {
  userId: string;
  email: string;
  tenantId: string | null;
  role: string | null;
  mfaEnabled?: boolean;
}
export function authMe(): Promise<AuthMeResponse> {
  return api.get<AuthMeResponse>('/auth/me');
}

/** POST /auth/mfa/setup — begin enrolment; returns a QR data URL + the secret. */
export interface MfaSetupResult {
  qrDataUrl: string;
  secret: string;
  otpauthUrl: string;
}
export function mfaSetup(): Promise<MfaSetupResult> {
  return api.post<MfaSetupResult>('/auth/mfa/setup');
}

/** POST /auth/mfa/verify — confirm the first OTP; returns the recovery codes (once). */
export interface MfaVerifyResult {
  enabled: boolean;
  recoveryCodes: string[];
}
export function mfaVerify(otp: string): Promise<MfaVerifyResult> {
  return api.post<MfaVerifyResult>('/auth/mfa/verify', { otp });
}

/** POST /auth/mfa/disable — turn MFA off (requires a current OTP). */
export function mfaDisable(otp: string): Promise<void> {
  return api.post<void>('/auth/mfa/disable', { otp });
}

// --- CMS (CDC §10) ----------------------------------------------------------
// Shapes mirrored by hand from packages/contracts/src/cms.ts — this SPA
// deliberately does not import the contracts package (see the header).

export const CMS_KINDS = ['page', 'module', 'partner', 'offer', 'testimonial', 'resource', 'settings'] as const;
export type CmsKind = (typeof CMS_KINDS)[number];
export const CMS_LOCALES = ['fr', 'en', 'ar'] as const;
export type CmsLocale = (typeof CMS_LOCALES)[number];

export interface CmsSeo {
  title?: string;
  description?: string;
  image?: string;
  canonical?: string;
  noindex?: boolean;
}
export type CmsData = Record<string, string | boolean | number | string[] | null>;

export interface CmsDocument {
  id: string;
  kind: CmsKind;
  slug: string;
  locale: CmsLocale;
  title: string;
  data: CmsData;
  seo: CmsSeo;
  status: 'draft' | 'published';
  position: number;
  version: number;
  publishedAt: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CmsRevision {
  id: string;
  documentId: string;
  version: number;
  title: string;
  data: CmsData;
  seo: CmsSeo;
  status: string;
  note: string | null;
  authorEmail: string | null;
  createdAt: string;
}
export interface CmsMedia {
  id: string;
  filename: string;
  mimeType: string;
  dataUri?: string;
  alt: string;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}

// --- leads (CDC §6 commercial pipeline) -------------------------------------
// The marketing site's contact + demo forms land in the control-plane `leads`
// table; this is where the platform's sales team reads and triages them.
// Shapes mirrored by hand from packages/contracts/src/lead.ts.

export const LEAD_KINDS = ['contact', 'demo'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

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
  details: Record<string, unknown>;
  utm: Record<string, string>;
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

export function listLeads(q: { kind?: string; status?: string; limit?: number; offset?: number } = {}): Promise<ListLeadsResult> {
  const params = new URLSearchParams();
  if (q.kind) params.set('kind', q.kind);
  if (q.status) params.set('status', q.status);
  if (q.limit !== undefined) params.set('limit', String(q.limit));
  if (q.offset !== undefined) params.set('offset', String(q.offset));
  const qs = params.toString();
  return api.get<ListLeadsResult>(`/admin/leads${qs ? `?${qs}` : ''}`);
}
export function getLead(id: string): Promise<{ lead: LeadResponse }> {
  return api.get<{ lead: LeadResponse }>(`/admin/leads/${id}`);
}
export function updateLead(id: string, body: { status?: string; notes?: string | null }): Promise<{ lead: LeadResponse }> {
  return api.patch<{ lead: LeadResponse }>(`/admin/leads/${id}`, body);
}

// --- subscription change requests (0043) ------------------------------------
// Standing up an organization is self-service and reaches nobody; deciding what
// it PAYS is the platform owner's call, and this is that queue. Approving is
// what applies the tier. Shapes mirrored by hand from
// packages/contracts/src/subscription-request.ts.

export const SUBSCRIPTION_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type SubscriptionRequestStatus = (typeof SUBSCRIPTION_REQUEST_STATUSES)[number];

export interface SubscriptionRequestResponse {
  id: string;
  tenantId: string;
  tenantName: string | null;
  /** The tier the school held WHEN IT ASKED — it may have moved since. */
  currentTier: string;
  requestedTier: string;
  status: SubscriptionRequestStatus;
  message: string | null;
  requestedBy: string | null;
  requestedByEmail: string | null;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedByEmail: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}
export interface ListSubscriptionRequestsResult {
  requests: SubscriptionRequestResponse[];
  total: number;
}

export function listSubscriptionRequests(
  q: { status?: string; limit?: number; offset?: number } = {},
): Promise<ListSubscriptionRequestsResult> {
  const params = new URLSearchParams();
  if (q.status) params.set('status', q.status);
  if (q.limit !== undefined) params.set('limit', String(q.limit));
  if (q.offset !== undefined) params.set('offset', String(q.offset));
  const qs = params.toString();
  return api.get<ListSubscriptionRequestsResult>(`/admin/subscription-requests${qs ? `?${qs}` : ''}`);
}

/** Approve (applies the tier) or reject (leaves it alone). Audited server-side. */
export function reviewSubscriptionRequest(
  id: string,
  body: { action: 'approve' | 'reject'; note?: string },
): Promise<{ request: SubscriptionRequestResponse }> {
  return api.post<{ request: SubscriptionRequestResponse }>(`/admin/subscription-requests/${id}/review`, body);
}

// --- tenant provisioning (super admin creates org + first Admin) ------------
// Same control-plane path as self-service registration; the gateway mints the
// temporary password, returns it once and best-effort emails the prospect.

export interface CreateTenantInput {
  tenantName: string;
  tenantCode: string;
  email: string;
  userFullName?: string;
  phone?: string;
  orgType?: string;
  country?: string;
  language?: string;
  contactPerson?: string;
}
export interface CreateTenantResult {
  tenantId: string;
  code: string;
  name: string;
  adminEmail: string;
  /** The password of the account created for this school, shown once. */
  temporaryPassword: string;
  /** Where the Admin signs in. */
  loginUrl: string;
  emailed: boolean;
}
export function createTenant(input: CreateTenantInput): Promise<CreateTenantResult> {
  return api.post<CreateTenantResult>('/admin/tenants', input);
}

export const cms = {
  list: (q: { kind?: string; locale?: string; status?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
    return api.get<{ documents: CmsDocument[] }>(`/admin/cms/documents${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => api.get<{ document: CmsDocument }>(`/admin/cms/documents/${id}`),
  create: (body: Record<string, unknown>) => api.post<{ document: CmsDocument }>('/admin/cms/documents', body),
  update: (id: string, body: Record<string, unknown>) =>
    api.patch<{ document: CmsDocument }>(`/admin/cms/documents/${id}`, body),
  publish: (id: string) => api.post<{ document: CmsDocument }>(`/admin/cms/documents/${id}/publish`),
  unpublish: (id: string) => api.post<{ document: CmsDocument }>(`/admin/cms/documents/${id}/unpublish`),
  remove: (id: string) => api.del<void>(`/admin/cms/documents/${id}`),
  revisions: (id: string) => api.get<{ revisions: CmsRevision[] }>(`/admin/cms/documents/${id}/revisions`),
  restore: (id: string, version: number) =>
    api.post<{ document: CmsDocument }>(`/admin/cms/documents/${id}/revisions/${version}/restore`),
  media: () => api.get<{ media: CmsMedia[] }>('/admin/cms/media'),
  mediaItem: (id: string) => api.get<{ media: CmsMedia }>(`/admin/cms/media/${id}`),
  upload: (body: { filename: string; mimeType: string; dataUri: string; alt: string }) =>
    api.post<{ media: CmsMedia }>('/admin/cms/media', body),
  removeMedia: (id: string) => api.del<void>(`/admin/cms/media/${id}`),
};

// --- site analytics (CDC §16) ----------------------------------------------

export interface SiteAnalyticsSummary {
  from: string;
  to: string;
  visitors: number;
  pageViews: number;
  sources: { source: string; visitors: number }[];
  demoRequests: number;
  contactRequests: number;
  conversionRate: number;
  topPages: { path: string; views: number }[];
  campaigns: { campaign: string; visitors: number; conversions: number }[];
  events: { event: string; count: number }[];
  languages: { language: string; visitors: number }[];
  countries: { country: string; visitors: number }[];
  formAbandonments: number;
}

export function siteAnalytics(from?: string, to?: string) {
  const qs = new URLSearchParams();
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  const s = qs.toString();
  return api.get<{ summary: SiteAnalyticsSummary }>(`/admin/analytics${s ? `?${s}` : ''}`);
}

// --- cross-tenant feedback -------------------------------------------------

export const FEEDBACK_STATUSES = ['pending', 'analyzing', 'fixing', 'resolved', 'failed'] as const;

export interface AdminFeedbackItem {
  id: string;
  tenantId: string;
  tenantName: string | null;
  type: string;
  description: string;
  pageUrl: string | null;
  hasScreenshot: boolean;
  screenshotUrl?: string | null;
  status: string;
  resolutionLog: string | null;
  reporterUserId: string | null;
  reporterEmail: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ListFeedbackResult {
  items: AdminFeedbackItem[];
  total: number;
  limit: number;
  offset: number;
  statusCounts: Record<string, number>;
}

export function listFeedback(q: {
  search?: string;
  status?: string;
  type?: string;
  tenantId?: string;
  limit: number;
  offset: number;
}): Promise<ListFeedbackResult> {
  const p = new URLSearchParams({ limit: String(q.limit), offset: String(q.offset) });
  if (q.search) p.set('search', q.search);
  if (q.status) p.set('status', q.status);
  if (q.type) p.set('type', q.type);
  if (q.tenantId) p.set('tenantId', q.tenantId);
  return api.get<ListFeedbackResult>(`/admin/feedback?${p.toString()}`);
}
export function getFeedback(tenantId: string, id: string): Promise<{ feedback: AdminFeedbackItem }> {
  return api.get(`/admin/feedback/${tenantId}/${id}`);
}
export function setFeedbackStatus(tenantId: string, id: string, status: string, resolutionLog?: string): Promise<{ ok: boolean; status: string }> {
  return api.post(`/admin/feedback/${tenantId}/${id}/status`, { status, ...(resolutionLog !== undefined ? { resolutionLog } : {}) });
}
// NOTE: there is deliberately no client for POST /admin/feedback/:tenant/:id/fix.
// Queueing a report asks the AI Fixer to write code from user-submitted text, so
// the backoffice does not offer it — triage here is status-only. The endpoint
// itself stays for the automation watcher; see FeedbackPage.tsx.

// --- platform assistant ----------------------------------------------------

export interface AssistantReply {
  answer: string;
  configured: boolean;
}
/** Ask the read-only platform assistant (metadata only — no tenant business data). */
export function askAssistant(question: string): Promise<AssistantReply> {
  return api.post<AssistantReply>('/admin/assistant', { question });
}

// --- login (super-admin only) ----------------------------------------------

export type LoginResult = { status: 'ok' } | { status: 'mfa'; mfaToken: string };

/** Reject a token that is valid but not a platform owner (server also enforces). */
function acceptIfSuperAdmin(token: string, email: string): void {
  const claims = decodeJwt(token);
  if (claims.isSuperAdmin !== true) {
    throw new ApiError(403, 'This account is not a platform administrator.');
  }
  saveSession(token, email);
}

export async function login(email: string, password: string): Promise<LoginResult> {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: email, password }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    mfaRequired?: boolean;
    mfaToken?: string;
    message?: string;
  };
  if (res.status === 401) throw new ApiError(401, 'Wrong email or password.');
  if (!res.ok) throw new ApiError(res.status, data.message ?? 'Sign-in failed.');
  if (data.mfaRequired && data.mfaToken) return { status: 'mfa', mfaToken: data.mfaToken };
  if (!data.token) throw new ApiError(500, 'No token returned.');
  acceptIfSuperAdmin(data.token, email);
  return { status: 'ok' };
}

export async function mfaLogin(mfaToken: string, otp: string, email: string): Promise<void> {
  const res = await fetch(`${BASE}/auth/mfa/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mfaToken, otp }),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; message?: string };
  if (!res.ok || !data.token) throw new ApiError(res.status, data.message ?? 'Invalid code.');
  acceptIfSuperAdmin(data.token, email);
}

// --- Paid self-service registrations (/admin/registrations) ---------------
// Hand-mirrors RegistrationAdminRow in packages/contracts/src/self-registration.ts.
export const REGISTRATION_STATUSES = [
  'pending_email',
  'email_verified',
  'checkout_open',
  'paid',
  'provisioning',
  'completed',
  'failed',
  'flagged',
  'expired',
  'canceled',
] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export interface RegistrationAdminRow {
  id: string;
  status: RegistrationStatus;
  tenantName: string;
  tenantCode: string;
  adminEmail: string;
  contactEmail: string;
  country: string | null;
  tier: string;
  interval: string;
  paymentStatus: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  attempts: number;
  lastError: string | null;
  flagReason: string | null;
  tenantId: string | null;
  createdAt: string;
  emailVerifiedAt: string | null;
  paidAt: string | null;
  completedAt: string | null;
}

export function listRegistrations(
  q: { status?: string; limit?: number } = {},
): Promise<{ registrations: RegistrationAdminRow[]; counts: Record<string, number> }> {
  const params = new URLSearchParams();
  if (q.status) params.set('status', q.status);
  if (q.limit !== undefined) params.set('limit', String(q.limit));
  const qs = params.toString();
  return api.get(`/admin/registrations${qs ? `?${qs}` : ''}`);
}

export async function retryRegistration(id: string): Promise<RegistrationAdminRow> {
  return (await api.post<{ registration: RegistrationAdminRow }>(`/admin/registrations/${encodeURIComponent(id)}/retry`)).registration;
}

export async function cancelRegistration(id: string): Promise<RegistrationAdminRow> {
  return (await api.post<{ registration: RegistrationAdminRow }>(`/admin/registrations/${encodeURIComponent(id)}/cancel`)).registration;
}
