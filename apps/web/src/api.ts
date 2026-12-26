// Tiny API helper — the only file that knows the gateway's address.
// The frontend talks to the backend ONLY through these HTTP calls.
//
// Error messages: a message the SERVER sends (`body.message`) is shown as sent. The fallbacks
// below are interface text — translated when thrown (`translate`), public endpoints' from the
// common catalogue, dashboard endpoints' from the `errors` namespace.

import { msg, translate } from './i18n/runtime';
import type { TranslationKey } from './i18n';
import { showPdfPreview } from './utils/pdfPreview';

import { gatewayBase } from './gateway-url';

const BASE = gatewayBase();
const TOKEN_KEY = 'eduscola.token';
const USER_KEY = 'eduscola.user';

export interface SessionUser {
  userId: string;
  tenantId: string;
  school: string;
  role: string | null;
}

export interface MeResponse {
  userId: string;
  tenantId: string;
  correlationId: string;
}

/** Shape of GET /auth/me — identity read straight from the verified JWT. */
export interface AuthMeResponse {
  userId: string;
  email: string;
  tenantId: string;
  role: string | null;
  /**
   * 'permanent' | 'vacataire' | 'contractuel' | null — resolved server-side
   * from the teacher record matching this account's email (never client-set).
   * Drives the Teacher sidebar/feature split; null for every other role.
   */
  teacherType?: string | null;
  /** Whether the account's email has been verified (see /auth/verify). */
  emailVerified?: boolean;
  /** Whether TOTP MFA is active for this account (Phase 2). */
  mfaEnabled?: boolean;
  /** Epoch secs by which an MFA-less account must enrol when MFA is enforced. */
  mfaGraceUntil?: number | null;
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function saveSession(token: string, user: SessionUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function loadUser(): SessionUser | null {
  const raw = localStorage.getItem(USER_KEY);
  return raw ? (JSON.parse(raw) as SessionUser) : null;
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  // Logging out while "logged in as" someone drops the parked Admin session too:
  // a token left behind in storage is a session nobody is watching.
  localStorage.removeItem(IMPERSONATOR_KEY);
}

// ---------------------------------------------------------------------------
// "Log in as" (impersonation). The Admin's OWN session is parked under this key
// while the impersonated one occupies the normal slot, so every provider and
// page behaves exactly as it does for that person — the only thing that knows
// the difference is the banner in AppShell, which reads impersonatorSession().
// Both transitions are a full navigation, not a state update: subscription,
// branding, academic year and the scoped caches all boot from storage, and a
// hot swap would leave half of them describing the previous person.
// ---------------------------------------------------------------------------
const IMPERSONATOR_KEY = 'eduscola.impersonator';

export interface ImpersonatedUser extends SessionUser {
  email: string;
  fullName: string | null;
}

interface ParkedSession {
  token: string;
  user: SessionUser;
  /** Who is being viewed — for the banner only. */
  viewing: ImpersonatedUser;
}

/** The Admin session parked behind a "log in as" view, or null when not impersonating. */
export function impersonatorSession(): ParkedSession | null {
  try {
    const raw = localStorage.getItem(IMPERSONATOR_KEY);
    return raw ? (JSON.parse(raw) as ParkedSession) : null;
  } catch {
    return null;
  }
}

/** POST /users/impersonate — mint a session as a student/teacher/parent of this school (Admin only). */
export async function apiImpersonateUser(target: { userId?: string; email?: string; record?: { kind: 'student' | 'teacher' | 'parent'; id: string } }): Promise<{ token: string; user: ImpersonatedUser }> {
  const res = await fetch(`${BASE}/users/impersonate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(target),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    if (body.code === 'staff_account') {
      throw new Error(translate('This e-mail address belongs to an Admin or Manager account of the school, so it cannot be opened. A student, teacher or parent needs their own address.'));
    }
    throw new Error(body.message ?? translate('Could not open this session'));
  }
  return (await res.json()) as { token: string; user: ImpersonatedUser };
}

/** Park the current (Admin) session, adopt the impersonated one and reload into the dashboard. */
export function startImpersonation(result: { token: string; user: ImpersonatedUser }): void {
  const token = getToken();
  const user = loadUser();
  if (!token || !user) throw new Error(translate('No session to return to'));
  localStorage.setItem(IMPERSONATOR_KEY, JSON.stringify({ token, user, viewing: result.user } satisfies ParkedSession));
  saveSession(result.token, { userId: result.user.userId, tenantId: result.user.tenantId, school: result.user.school, role: result.user.role });
  window.location.assign('/dashboard');
}

/** Drop the impersonated session and restore the parked Admin one. */
export function endImpersonation(returnTo = '/dashboard/users'): void {
  const parked = impersonatorSession();
  localStorage.removeItem(IMPERSONATOR_KEY);
  if (parked) saveSession(parked.token, parked.user);
  else clearSession();
  window.location.assign(parked ? returnTo : '/login');
}

const DEVICE_KEY = 'eduscola.deviceId';

/** A stable per-browser device id (for trusted-device tracking on the server). */
export function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = (crypto.randomUUID?.() ?? String(Date.now()) + Math.random().toString(16).slice(2));
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

/** Login outcome: a full session, or an MFA challenge that needs a second step. */
export type LoginResult =
  | { token: string; user: SessionUser }
  | { mfaRequired: true; mfaToken: string };

/**
 * POST /auth/login — token + user, OR an MFA challenge when the account has TOTP.
 *
 * `tenantCode` names the school being signed into, and sending it is REQUIRED,
 * not an optimisation: the SPA calls the gateway on the APEX origin
 * (VITE_GATEWAY_URL), so a sign-in started at {code}.<domain>/login still
 * arrives with the apex Host and the server can see no subdomain. Without it,
 * an account that belongs to several schools is signed into its HOME one and
 * then every following call — which DOES carry X-Tenant-Code from
 * window.location — is rejected with "Token does not belong to this tenant
 * subdomain". Same trap, same fix as apiGetPublicBranding.
 *
 * Null on the apex (no school named) → the server falls back to the home school,
 * which is the pre-existing behaviour for everyone with a single school.
 */
export async function apiLogin(username: string, password: string): Promise<LoginResult> {
  let res: Response;
  const tenantCode = getTenantCode();
  try {
    res = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...tenantHeader() },
      // Include credentials so the httpOnly session cookie is set/sent (dual-mode
      // with the Bearer token; either works).
      credentials: 'include',
      body: JSON.stringify({ username, password, deviceId: getDeviceId(), ...(tenantCode ? { tenantCode } : {}) }),
    });
  } catch {
    // fetch only rejects on a network-level failure (server down, CORS, offline).
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    // 401 is the common case: bad username/password. Surface a clear message and
    // fall back to the server's message (or a generic one) for anything else.
    if (res.status === 401) throw new Error(body.message ?? translate('Wrong username or password'));
    throw new Error(body.message ?? translate('Login failed ({status})', { status: res.status }));
  }
  return res.json();
}

/** POST /auth/mfa/login — finish an MFA login with a 6-digit TOTP code. */
export async function apiMfaLogin(mfaToken: string, otp: string): Promise<{ token: string; user: SessionUser }> {
  return mfaComplete('/auth/mfa/login', { mfaToken, otp, deviceId: getDeviceId() });
}
/** POST /auth/mfa/recovery — finish an MFA login with a one-time recovery code. */
export async function apiMfaRecovery(mfaToken: string, code: string): Promise<{ token: string; user: SessionUser }> {
  return mfaComplete('/auth/mfa/recovery', { mfaToken, code, deviceId: getDeviceId() });
}
async function mfaComplete(path: string, payload: Record<string, unknown>): Promise<{ token: string; user: SessionUser }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? translate('Verification failed'));
  }
  return res.json();
}

/** Which SSO providers the UI should offer (build-time flags; default off). */
export const ssoProviders = {
  google: import.meta.env.VITE_SSO_GOOGLE === 'true',
  microsoft: import.meta.env.VITE_SSO_MICROSOFT === 'true',
};
export const ssoEnabled = ssoProviders.google || ssoProviders.microsoft;

/** Full-page URL that starts the OAuth round-trip on the gateway. */
export function ssoLoginUrl(provider: 'google' | 'microsoft'): string {
  const tenant = getTenantCode();
  return `${BASE}/auth/sso/${provider}${tenant ? `?tenant=${encodeURIComponent(tenant)}` : ''}`;
}

/** POST /auth/mfa/setup — begin enrolment; returns a QR data URL + the secret. */
export async function apiMfaSetup(): Promise<{ qrDataUrl: string; secret: string; otpauthUrl: string }> {
  const res = await fetch(`${BASE}/auth/mfa/setup`, { method: 'POST', headers: authHeader(), credentials: 'include' });
  if (!res.ok) throw new Error(translate('Could not start MFA setup'));
  return res.json();
}
/** POST /auth/mfa/verify — confirm the first OTP; returns the recovery codes (once). */
export async function apiMfaVerify(otp: string): Promise<{ enabled: boolean; recoveryCodes: string[] }> {
  const res = await fetch(`${BASE}/auth/mfa/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    credentials: 'include',
    body: JSON.stringify({ otp }),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? translate('Invalid code'));
  return res.json();
}
/** POST /auth/mfa/disable — turn MFA off (requires a current OTP). */
export async function apiMfaDisable(otp: string): Promise<void> {
  const res = await fetch(`${BASE}/auth/mfa/disable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    credentials: 'include',
    body: JSON.stringify({ otp }),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? translate('Invalid code'));
}
/** POST /auth/logout — revoke the session server-side and clear the cookie. */
export async function apiLogout(headers: Record<string, string> = authHeader()): Promise<void> {
  try {
    await fetch(`${BASE}/auth/logout`, { method: 'POST', headers, credentials: 'include' });
  } catch {
    /* best-effort; the client clears local state regardless */
  }
}

/** Self-service registration input: create a new organization + its first Admin. */
export interface RegisterInput {
  email: string;
  password: string;
  tenantName: string;
  tenantCode: string;
  userFullName?: string;
  timezone?: string;
  // Enhanced registration (the 3-step wizard). All optional server-side, so the
  // minimal {email,password,tenantName,tenantCode} payload still registers.
  // No role field: an org's creator is always its Admin.
  phone?: string;
  orgType?: string;
  /** ISO 3166-1 alpha-2. */
  country?: string;
  language?: string;
  contactPerson?: string;
  /** Consent. The server accepts only `true`, and timestamps it server-side. */
  acceptTerms?: true;
  acceptPrivacy?: true;
}

/**
 * Registration outcome. Normally a token + user (auto-login), but when email
 * verification is enforced the server withholds the token and asks the new Admin
 * to activate their account from the emailed link first.
 */
export type RegisterResult =
  | { token: string; user: SessionUser }
  | { verificationRequired: true; email: string };

/** POST /auth/register — provision a NEW organization + Admin user. */
export async function apiRegister(input: RegisterInput): Promise<RegisterResult> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/auth/register`, {
      method: 'POST',
      // Carry the tenant context (X-Tenant-Code from the subdomain, if any). The
      // gateway REFUSES registration from a tenant context — creating a new org
      // is an apex-only action — so this is what lets the server enforce it, not
      // just the SPA hiding the route. On the apex the header is absent → allowed.
      headers: { 'Content-Type': 'application/json', ...tenantHeader() },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.status === 409) throw new Error(body.message ?? translate('That organization code or email is already taken'));
    throw new Error(body.message ?? translate('Registration failed ({status})', { status: res.status }));
  }
  return res.json();
}

/** POST /auth/verify — activate an account from the emailed token. */
export async function apiVerifyEmail(token: string): Promise<{ result: 'verified' | 'expired' | 'invalid'; email?: string }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? translate('Verification failed ({status})', { status: res.status }));
  }
  return res.json();
}

/** POST /auth/resend-verification — request a fresh activation link (always 200). */
export async function apiResendVerification(email: string): Promise<void> {
  try {
    await fetch(`${BASE}/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
}

// --- Paid self-service registration (/registrations) ----------------------
// Hand-mirrors packages/contracts/src/self-registration.ts. Prices are read from
// Stripe by the server; the browser never sends an amount.

export type RegistrationTier = 'starter' | 'professional' | 'enterprise';
export type RegistrationInterval = 'month' | 'year';
export type RegistrationStatus =
  | 'pending_email'
  | 'email_verified'
  | 'checkout_open'
  | 'paid'
  | 'provisioning'
  | 'completed'
  | 'failed'
  | 'flagged'
  | 'expired'
  | 'canceled';

export interface RegistrationPlanPrice {
  tier: RegistrationTier;
  interval: RegistrationInterval;
  available: boolean;
  amount: number | null;
  currency: string | null;
  maxStudents: number | null;
}

export interface RegistrationView {
  id: string;
  status: RegistrationStatus;
  tenantName: string;
  tenantCode: string;
  adminEmail: string;
  tier: RegistrationTier;
  interval: RegistrationInterval;
  emailVerified: boolean;
  workspaceUrl: string | null;
}

export interface RegistrationInput {
  tenantName: string;
  orgType: string;
  country: string;
  contactEmail: string;
  phone?: string;
  language: string;
  tenantCode: string;
  timezone?: string;
  adminFullName: string;
  adminEmail: string;
  password: string;
  tier: RegistrationTier;
  interval: RegistrationInterval;
  acceptTerms: true;
  acceptPrivacy: true;
}

const REGISTRATION_KEY = 'eduscola.registration';

/** The registration this browser may act on: its id and the access token the server gave it. */
export function storedRegistration(): { id: string; token: string } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(REGISTRATION_KEY) ?? 'null') as { id?: unknown; token?: unknown } | null;
    return raw && typeof raw.id === 'string' && typeof raw.token === 'string' ? { id: raw.id, token: raw.token } : null;
  } catch {
    return null;
  }
}

export function storeRegistration(id: string, token: string): void {
  try {
    localStorage.setItem(REGISTRATION_KEY, JSON.stringify({ id, token }));
  } catch {
    /* private mode: the email link still works */
  }
}

export function forgetRegistration(): void {
  try {
    localStorage.removeItem(REGISTRATION_KEY);
  } catch {
    /* nothing stored */
  }
}

async function registrationFetch<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/registrations${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...tenantHeader(),
        ...(token ? { 'X-Registration-Token': token } : {}),
      },
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string | string[] };
    const message = Array.isArray(body.message) ? body.message.join(' ') : body.message;
    const err = new Error(message ?? translate('Registration failed ({status})', { status: res.status })) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

export function apiRegistrationPlans(): Promise<{ open: boolean; plans: RegistrationPlanPrice[] }> {
  return registrationFetch('/plans');
}

export async function apiRegistrationCodeAvailable(code: string): Promise<boolean> {
  const res = await registrationFetch<{ available: boolean }>(`/code-availability?code=${encodeURIComponent(code)}`);
  return res.available === true;
}

export function apiCreateRegistration(input: RegistrationInput): Promise<{ id: string; accessToken: string; status: RegistrationStatus }> {
  return registrationFetch('', { method: 'POST', body: JSON.stringify(input) });
}

export function apiVerifyRegistration(
  token: string,
): Promise<{ result: 'verified'; id: string; accessToken: string; registration: RegistrationView } | { result: 'expired' | 'invalid' }> {
  return registrationFetch('/verify-email', { method: 'POST', body: JSON.stringify({ token }) });
}

export async function apiResendRegistration(email: string): Promise<void> {
  await registrationFetch('/resend', { method: 'POST', body: JSON.stringify({ email }) });
}

export async function apiRegistrationStatus(id: string, token: string): Promise<RegistrationView> {
  return (await registrationFetch<{ registration: RegistrationView }>(`/${encodeURIComponent(id)}`, {}, token)).registration;
}

export function apiRegistrationCheckout(
  id: string,
  token: string,
  plan: { tier?: RegistrationTier; interval?: RegistrationInterval } = {},
): Promise<{ url: string }> {
  return registrationFetch(`/${encodeURIComponent(id)}/checkout`, { method: 'POST', body: JSON.stringify(plan) }, token);
}

/**
 * Multi-tenant subdomain awareness. On a tenant subdomain
 * ({code}.eduscola.com, or {code}.localhost in dev) the SPA tells the Gateway
 * which tenant it's for via X-Tenant-Code; the Gateway enforces it matches the
 * JWT. On the apex / plain localhost this returns null and nothing changes.
 */
const RESERVED_SUBDOMAINS = new Set(['www', 'api', 'app', 'admin', 'static', 'assets', 'cdn', 'mail']);
const TENANT_CODE_RE = /^[a-z][a-z0-9_]*$/;

/**
 * Public tenant slug ↔ internal code. Hand-mirrors tenantSlugFromCode /
 * tenantCodeFromSlug in @eduscola/contracts (the web app deliberately does not
 * import it). Codes forbid hyphens, so `_` ↔ `-` is a bijection: the hostname
 * label is the SLUG (iteam-university.eduscola.net) because underscores are not
 * valid in DNS names or TLS certificates, while everything internal — the JWT's
 * tenantId, X-Tenant-Code, every comparison — stays the CODE (iteam_university).
 * Only hostname parsing/composition crosses through these two functions.
 */
export function tenantSlugFromCode(code: string): string {
  return code.replace(/_/g, '-');
}
function tenantCodeFromSlug(slug: string): string {
  return slug.replace(/-/g, '_');
}

export function getTenantCode(): string | null {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname.toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  const labels = host.split('.');
  if (labels.length < 2) return null;

  let candidate: string;
  // MUST mirror extractTenantCode() in the gateway: this value is sent as
  // X-Tenant-Code, which OUTRANKS the Host header server-side, so a mismatch
  // here silently overrides the server's own (correct) answer.
  const base = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (base) {
    // Anchored: a tenant host is EXACTLY one label deeper than the base domain.
    // Without this, an app served at a deeper name (test.admin.iteam.courses)
    // reports tenant "test" and every request 403s.
    if (host === base) return null;
    if (!host.endsWith(`.${base}`)) return null;
    const prefix = host.slice(0, -(base.length + 1));
    if (!prefix || prefix.includes('.')) return null;
    candidate = prefix;
  } else {
    const isLocalhostSub = labels.length === 2 && labels[labels.length - 1] === 'localhost';
    const isDomainSub = labels.length >= 3;
    if (!isLocalhostSub && !isDomainSub) return null;
    candidate = labels[0];
  }

  if (RESERVED_SUBDOMAINS.has(candidate)) return null;
  // The hostname label is the public SLUG — decode it to the internal code,
  // exactly as extractTenantCode does server-side.
  const code = tenantCodeFromSlug(candidate);
  return TENANT_CODE_RE.test(code) ? code : null;
}

/**
 * `override` names a school explicitly (a public page reached on the apex with
 * `?org=<code>` — the address bar names no school, so the host cannot).
 */
function tenantHeader(override?: string): Record<string, string> {
  const code = override?.trim() || getTenantCode();
  return code ? { 'X-Tenant-Code': code } : {};
}

/**
 * Build the URL to land a freshly-authenticated session on the tenant's own
 * subdomain (production only — needs VITE_PUBLIC_DOMAIN). localStorage is
 * per-origin, so the session is handed off in the URL fragment and consumed +
 * cleaned on load by consumeSessionFromHash(). Returns null in dev (no domain
 * configured) or when we're already on the right subdomain → caller navigates
 * normally, so nothing changes locally.
 */
/**
 * Move a freshly-authenticated session onto its OWN tenant subdomain.
 * `tenantId` is what the gateway's subdomain guard compares against
 * (context.middleware: req.tenantCode !== claims.tenantId), so it is also the
 * correct redirect target. Returns true when a navigation was started — callers
 * must then stop, since the page is going away. Returns false in dev (no
 * VITE_PUBLIC_DOMAIN) or when we're already on the right host, so the caller
 * routes normally and local development is unaffected.
 */
export function landOnTenantSubdomain(user: SessionUser, path = '/dashboard'): boolean {
  const url = subdomainRedirectUrl(user.tenantId, path);
  if (!url) return false;
  window.location.assign(url);
  return true;
}

/** The workspace host a registration will get ({slug}.<domain>), for display only. Null without a public domain. */
export function workspaceHostPreview(code: string): string | null {
  const domain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim().replace(/^\.+|\.+$/g, '');
  return domain && code ? `${tenantSlugFromCode(code)}.${domain}` : null;
}

export function subdomainRedirectUrl(code: string, path: string): string | null {
  // Two SEPARATE switches on purpose. VITE_PUBLIC_DOMAIN tells us how to PARSE
  // the current host (see getTenantCode) and must be set wherever the app is
  // served on a multi-label name. VITE_TENANT_SUBDOMAINS says the DNS + vhost
  // for {code}.<domain> actually point at this app — only then is redirecting
  // there safe. Deployments where the wildcard is owned by another site must
  // set the first and leave the second off, or login would strand users on it.
  if (import.meta.env.VITE_TENANT_SUBDOMAINS !== 'true') return null;
  const domain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  if (!domain || getTenantCode() === code) return null;
  // The host carries the public SLUG, never the raw code (underscores are not
  // valid in hostnames/certs); getTenantCode() on the far side decodes it back.
  return `${window.location.protocol}//${tenantSlugFromCode(code)}.${domain}${path}${sessionHash()}`;
}

/**
 * A school's PUBLIC page URL (e.g. its /pre-enroll form) for sharing with
 * applicants — deliberately NOT subdomainRedirectUrl, which appends the signed-in
 * session (`#session=…`) and would hand the admin's token to whoever gets the link.
 *
 * On the school's own host, that host. Otherwise its {slug}.<domain> when tenant
 * subdomains are live. Null when neither exists (dev on localhost, or the apex
 * with subdomains off), because a public page there cannot tell which school it is
 * for and the gateway answers 400.
 */
export function tenantPublicUrl(code: string, path: string): string | null {
  if (getTenantCode() === code) return `${window.location.origin}${path}`;
  if (import.meta.env.VITE_TENANT_SUBDOMAINS !== 'true') return null;
  const domain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  if (!domain) return null;
  return `${window.location.protocol}//${tenantSlugFromCode(code)}.${domain}${path}`;
}

/** The `#session=` handoff fragment, empty when there is no session to carry. */
function sessionHash(): string {
  const token = getToken();
  const userRaw = localStorage.getItem(USER_KEY);
  return token && userRaw
    ? `#session=${encodeURIComponent(JSON.stringify({ token, user: JSON.parse(userRaw) }))}`
    : '';
}

/**
 * Move into a school the signed-in person has just created, with the session of
 * their account THERE. On a school's own address the session is only handed over:
 * this address keeps the one it has.
 */
export function enterCreatedSchool(session: { token: string; user: SessionUser }, path = '/dashboard'): void {
  const hash = `#session=${encodeURIComponent(JSON.stringify(session))}`;
  const url = tenantPublicUrl(session.user.tenantId, path);
  if (url) {
    window.location.assign(`${url}${hash}`);
    return;
  }
  const domain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  if (getTenantCode() !== null && domain) {
    window.location.assign(`${window.location.protocol}//${domain}${path}${hash}`);
    return;
  }
  saveSession(session.token, session.user);
  window.location.assign(path);
}

/** Adopt a session handed off in the URL fragment (see subdomainRedirectUrl), then scrub it. */
export function consumeSessionFromHash(): void {
  if (typeof window === 'undefined' || !window.location.hash.startsWith('#session=')) return;
  try {
    const { token, user } = JSON.parse(decodeURIComponent(window.location.hash.slice('#session='.length)));
    if (token && user) saveSession(token, user);
  } catch {
    /* ignore malformed handoff */
  }
  history.replaceState(null, '', window.location.pathname + window.location.search);
}

/**
 * The academic year the user is browsing (the header selector), sent on every authenticated call
 * as X-Academic-Year so the server reads and writes THAT year's data - a school split into one
 * schema per year (docs/architecture/year-schemas.md) routes on it; a school that is not split
 * ignores it. Set by AcademicYearProvider; undefined = none chosen yet (the server uses the
 * active year). A call that names a year itself (?academicYearId=, a body field) still wins.
 */
let browsedAcademicYear: string | undefined;
export function setBrowsedAcademicYear(id: string | undefined): void {
  browsedAcademicYear = id;
}

function authHeader(): Record<string, string> {
  return {
    Authorization: `Bearer ${getToken() ?? ''}`,
    ...tenantHeader(),
    ...(browsedAcademicYear ? { 'X-Academic-Year': browsedAcademicYear } : {}),
  };
}

/** For the calls that must work WHATEVER year is selected - the year list itself, which is how a stale selection is repaired. */
function authHeaderAnyYear(): Record<string, string> {
  return { Authorization: `Bearer ${getToken() ?? ''}`, ...tenantHeader() };
}

/**
 * If the server rejects our token (401), the session is dead (expired/invalid).
 * Clear it and send the user back to login instead of leaving the app in a
 * half-logged-in, error-spamming state.
 *
 * A 403 is ALSO terminal in one specific case: we're on tenant A's subdomain
 * holding a valid token for tenant B, so the gateway's subdomain guard rejects
 * every authenticated call ("Token does not belong to this tenant subdomain").
 * That is unrecoverable in place, so bounce the session to the subdomain it
 * actually belongs to. Gated on a local code mismatch, so an ordinary
 * permission 403 (RBAC, @Feature) never triggers a redirect.
 */
function handleUnauthorized(res: Response): void {
  if (res.status === 401) {
    clearSession();
    if (window.location.pathname !== '/login') window.location.assign('/login');
    return;
  }
  if (res.status === 403) {
    reconcileSessionWithHost();
  }
}

/**
 * A session belongs to one school, and so does an address: when the two disagree
 * ("Token does not belong to this tenant subdomain"), the person signs in again here
 * with the account they have in THIS school. Idle when they agree.
 */
export function reconcileSessionWithHost(): 'agreed' | 'blocked' {
  const host = getTenantCode();
  const user = loadUser();
  if (!host || !user || host === user.tenantId) return 'agreed';
  clearSession();
  if (window.location.pathname !== '/login') window.location.assign('/login');
  return 'blocked';
}

/** POST /auth/change-password — rotate your OWN password (needs the current one). */
export async function apiChangePassword(currentPassword: string, newPassword: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    // A 401 here means "wrong CURRENT password", NOT a dead session — deliberately
    // do NOT clear the token or redirect; just surface the message.
    throw new Error(body.message ?? translate('Change failed ({status})', { status: res.status }));
  }
}

/** POST /auth/admin/reset-password — Admin sets another user's password (own tenant only). */
/** Roles an Admin may hand out with apiAdminSetPassword (never Admin). */
export type SettableRole = 'Student' | 'Teacher' | 'Parent';

/**
 * POST /auth/admin/set-password — give someone in your school a password,
 * creating their login if they don't have one yet (bulk-imported students and
 * teachers usually don't). `role` is only used when the account is created; it
 * never re-roles an existing user. Only the account of this school is concerned.
 */
export async function apiAdminSetPassword(
  email: string,
  newPassword: string,
  role: SettableRole,
  fullName?: string,
): Promise<{ created: boolean; emailed: boolean }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/auth/admin/set-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify({ email, newPassword, role, ...(fullName ? { fullName } : {}) }),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    handleUnauthorized(res);
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? translate('Could not set the password ({status})', { status: res.status }));
  }
  return res.json();
}

export async function apiAdminResetPassword(email: string, newPassword: string): Promise<{ emailed: boolean }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/auth/admin/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify({ email, newPassword }),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? translate('Reset failed ({status})', { status: res.status }));
  }
  const body = (await res.json().catch(() => ({}))) as { emailed?: boolean };
  return { emailed: !!body.emailed };
}

/** GET /me — the protected endpoint; proves the token works. */
export async function apiMe(): Promise<MeResponse> {
  const res = await fetch(`${BASE}/me`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Not authenticated'));
  }
  return res.json();
}

/** GET /auth/me — identity (userId, email, tenantId) read from the verified JWT. */
export async function apiAuthMe(): Promise<AuthMeResponse> {
  const res = await fetch(`${BASE}/auth/me`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Not authenticated'));
  }
  return res.json();
}

/** What the "create another school" form collects. Everything but the first two is optional. */
export interface CreateSchoolInput {
  tenantName: string;
  tenantCode: string;
  timezone?: string;
  orgType?: string;
  country?: string;
  language?: string;
}

/**
 * POST /auth/schools — stand up ANOTHER school from inside the app and become
 * its Admin. No platform-owner approval: creating an organisation never needed
 * one from the public signup page either.
 *
 * The answer carries the session of their account there (see enterCreatedSchool).
 */
export async function apiCreateSchool(input: CreateSchoolInput): Promise<{ token: string; user: SessionUser }> {
  const res = await fetch(`${BASE}/auth/schools`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken() ?? ''}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? translate('Could not create the organisation'));
  }
  return ((await res.json()) as { session: { token: string; user: SessionUser } }).session;
}

// --- Students ---------------------------------------------------------------

export interface Student {
  id: string;
  name: string;
  email: string;
  program_id?: string | null;
  created_at: string;
  // Roster fields — safe for every role that can see the list at all.
  first_name?: string | null;
  last_name?: string | null;
  class_id?: string | null;
  year?: string | null;
  /** The scheduling__academic_year this student belongs to (null when un-scoped). */
  academic_year_id?: string | null;
  // List filters / badges
  nationality?: string | null;
  gender?: string | null;
  is_redoublant?: boolean | null;
  is_scholarship?: boolean | null;
  is_cancelled?: boolean | null;
  is_definitive?: boolean | null;
  // Lifecycle (Scolarité)
  status?: StudentStatus | null;
  is_international?: boolean | null;
  specialization?: string | null;
  /**
   * Whether this student has a profile photo. The list carries the FLAG, never
   * the bytes — it is unbounded (2 000+ rows in the largest tenant), so the
   * images come from `apiListStudentPhotos` for the rows actually on screen.
   */
  has_photo?: boolean | null;
}

export const STUDENT_STATUSES = ['pre_enrolled', 'registered', 'graduated', 'dropped_out'] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];
/** Interface text — translate where rendered: `t(STUDENT_STATUS_LABELS[s])`. */
export const STUDENT_STATUS_LABELS: Record<StudentStatus, TranslationKey> = {
  pre_enrolled: msg('Pre-enrolled'),
  registered: msg('Registered'),
  graduated: msg('Graduated'),
  dropped_out: msg('Dropped out'),
};

/**
 * The full enrolment record returned by GET /students/:id — Admin/Manager only,
 * because it carries identity documents, home address, parent contacts and fees.
 * Every field is optional: imported records are uneven, and a student created
 * through the Add form has only name/email/program.
 */
export interface StudentDetail extends Student {
  applicant_id?: string | null;
  updated_at?: string | null;
  gender?: string | null;
  nationality?: string | null;
  date_of_birth?: string | null;
  place_of_birth?: string | null;
  cin?: string | null;
  passport?: string | null;
  /**
   * Display-size photo as a data URI, on the detail record only.
   *
   * Not settable through `apiUpdateStudent` — the server drops it from a PATCH
   * on purpose, because it is rendered as an `<img src>` and so has to arrive
   * through `apiSetStudentPhoto`, which validates it. May still hold a legacy
   * `/uploads/photos/...` path on rows imported from the old iTeam system;
   * `apiGetStudentPhoto` reports those as absent.
   */
  photo?: string | null;
  is_definitive?: boolean | null;
  is_scholarship?: boolean | null;
  is_redoublant?: boolean | null;
  has_professional_activity?: boolean | null;
  is_complete?: boolean | null;
  is_cancelled?: boolean | null;
  phone1?: string | null;
  phone2?: string | null;
  address?: string | null;
  email_pro?: string | null;
  parent_phone?: string | null;
  parent_email?: string | null;
  mother_name?: string | null;
  father_name?: string | null;
  arrival_date?: string | null;
  pre_registration_date?: string | null;
  bac_type?: string | null;
  bac_year?: number | null;
  bac_mention?: string | null;
  total_due?: string | number | null;
  total_paid?: string | number | null;
  academic_year_id?: string | null;
  previous_school?: string | null;
  previous_program?: string | null;
  previous_level?: string | null;
  previous_diploma?: string | null;
  previous_diploma_year?: number | null;
  // International students + re-enrolment
  visa_type?: string | null;
  visa_expiry?: string | null;
  equivalence_assessment?: string | null;
  language_proficiency?: string | null;
  previous_student_id?: string | null;
}

/** A cohort ("classe"): the group a student belongs to for the year. */
export interface Cohort {
  id: string;
  name: string;
  program_id?: string | null;
  level?: string | null;
  year?: string | null;
  capacity?: number | null;
  academic_year_id?: string | null;
  deleted_at?: string | null;
}

/** GET /students/:id — the full record. 403 for roles other than Admin/Manager. */
export async function apiGetStudent(id: string): Promise<StudentDetail> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(id)}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to load student'));
  }
  return (await res.json()).student as StudentDetail;
}

/** PATCH /students/:id — save edited fields. Only the keys supplied are changed. */
export async function apiUpdateStudent(
  id: string,
  fields: Partial<StudentDetail>,
): Promise<StudentDetail> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(fields),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to save student'));
  }
  return (await res.json()).student as StudentDetail;
}

/**
 * GET /students/export — every column for every student, for the CSV export.
 * Admin/Manager only (403 otherwise); a separate endpoint from the list because
 * the list is intentionally free of PII that teachers must not see.
 */
export async function apiExportStudents(): Promise<StudentDetail[]> {
  const res = await fetch(`${BASE}/students/export`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to export students'));
  }
  return (await res.json()).students as StudentDetail[];
}

/** Per-class CC/Exam split. Nulls mean "no override — use the program formula". */
export interface GradingFormula {
  ccWeight: number | null;
  examWeight: number | null;
}

/** GET /classes/:id/grading-formula */
export async function apiGetGradingFormula(classId: string): Promise<GradingFormula> {
  const res = await fetch(`${BASE}/classes/${encodeURIComponent(classId)}/grading-formula`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load the grading formula'));
  }
  return (await res.json()) as GradingFormula;
}

/** PATCH /classes/:id/grading-formula — pass both null to clear the override. */
export async function apiSetGradingFormula(classId: string, ccWeight: number | null, examWeight: number | null): Promise<GradingFormula> {
  const res = await fetch(`${BASE}/classes/${encodeURIComponent(classId)}/grading-formula`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ ccWeight, examWeight }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to save the grading formula'));
  }
  return (await res.json()) as GradingFormula;
}

/** GET /classes/cohorts — reference data for resolving class_id to a name (optionally scoped to a year). */
export async function apiListCohorts(academicYearId?: string): Promise<Cohort[]> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/classes/cohorts${qs}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load cohorts'));
  }
  return (await res.json()).cohorts as Cohort[];
}

/** DELETE /classes/cohorts/:id — soft-delete (Admin/Manager only); 404 if unknown or already deleted. */
export async function apiDeleteCohort(id: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/cohorts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to delete the cohort'));
  }
}

/** GET /students — this tenant's students (optionally scoped to a year/class/nationality, or text-searched). */
export async function apiListStudents(filters?: string | {
  academicYearId?: string;
  classId?: string;
  programId?: string;
  nationality?: string;
  search?: string;
  status?: StudentStatus;
  /** Statuses to leave out (the default Scolarité list hides archived students). */
  excludeStatus?: StudentStatus[];
}): Promise<Student[]> {
  // Back-compat: callers may pass a bare academic-year id (the old signature).
  const normalized = typeof filters === 'string' ? { academicYearId: filters } : (filters ?? {});
  const qs = new URLSearchParams();
  if (normalized.academicYearId) qs.set('academicYearId', normalized.academicYearId);
  if (normalized.classId) qs.set('classId', normalized.classId);
  if (normalized.programId) qs.set('programId', normalized.programId);
  if (normalized.nationality) qs.set('nationality', normalized.nationality);
  if (normalized.search) qs.set('search', normalized.search);
  if (normalized.status) qs.set('status', normalized.status);
  if (normalized.excludeStatus?.length) qs.set('excludeStatus', normalized.excludeStatus.join(','));
  const q = qs.toString();
  const res = await fetch(`${BASE}/students${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load students'));
  }
  const data = await res.json();
  return data.students as Student[];
}

/**
 * POST /students — create a student with the full enrolment record.
 *
 * `credentials.sendEmail` (Admin only) tells the gateway to provision the
 * Student login (creating it if needed) and email the temporary password —
 * the welcome email. All enrolment fields are optional server-side, so the
 * minimal {name, email} call that seed scripts rely on still works.
 */
export async function apiCreateStudent(
  fields: Partial<StudentDetail> & { name: string; email: string },
  credentials?: { sendEmail?: boolean; password?: string },
): Promise<StudentDetail & { credentials?: { created: boolean; emailed: boolean } | null }> {
  const res = await fetch(`${BASE}/students`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ ...fields, ...(credentials ? { credentials } : {}) }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to create student'));
  }
  return res.json();
}

/** DELETE /students/:id — delete a student (Admin/Manager only). */
export async function apiDeleteStudent(id: string): Promise<void> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to delete student'));
  }
}

// --- Student photos ---------------------------------------------------------

export interface StudentPhoto {
  studentId: string;
  /** ~320px data URI, or null when the student has no photo. */
  photo: string | null;
  /** ~96px data URI, or null. */
  thumbnail: string | null;
}

/**
 * GET /students/:id/photo — one student's photo, both sizes.
 *
 * Scope-checked rather than role-gated: a Teacher may fetch a face from their
 * own roster, a Student or Parent their own. A student the caller may not reach
 * answers 404, like every other scoped single-row read.
 */
export async function apiGetStudentPhoto(id: string): Promise<StudentPhoto> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(id)}/photo`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load the photo'));
  }
  return (await res.json()).photo as StudentPhoto;
}

/**
 * GET /students/photos?ids= — thumbnails for the rows about to be painted.
 *
 * One call for a whole roster instead of one per face. Students with no photo
 * are simply absent from the result, so the caller renders its placeholder for
 * them. The server caps a request at 200 ids; `useStudentPhotos` chunks for you.
 */
export async function apiListStudentPhotos(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const res = await fetch(`${BASE}/students/photos?ids=${encodeURIComponent(ids.join(','))}`, {
    headers: authHeader(),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load photos'));
  }
  const { photos } = (await res.json()) as { photos: { studentId: string; thumbnail: string }[] };
  return Object.fromEntries(photos.map((p) => [String(p.studentId), p.thumbnail]));
}

/**
 * POST /students/:id/photo — upload or replace a photo (Admin only).
 *
 * Both sizes are produced by `prepareStudentPhoto` in the browser; the server
 * re-checks format, size and pixel dimensions before storing them.
 */
export async function apiSetStudentPhoto(
  id: string,
  photo: { photo: string; thumbnail: string },
): Promise<StudentPhoto> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(id)}/photo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(photo),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to save the photo'));
  }
  return (await res.json()).photo as StudentPhoto;
}

/** DELETE /students/:id/photo — remove a photo (Admin only). */
export async function apiDeleteStudentPhoto(id: string): Promise<void> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(id)}/photo`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to remove the photo'));
  }
}

// --- Scolarité: pre-enrollment, registration, re-enrollment -----------------

/** POST /pre-enroll — PUBLIC, no auth header. Requires an X-Tenant-Code (the pre-enroll page is served on the school's subdomain, same as /login). */
export async function apiPreEnroll(fields: {
  firstName: string; lastName: string; email: string; dateOfBirth?: string; placeOfBirth?: string;
  cin?: string; gender?: string; photo?: string; photoThumbnail?: string;
  phone?: string; bacType?: string; bacYear?: number; previousInstitution?: string;
}): Promise<{ student: StudentDetail }> {
  const res = await fetch(`${BASE}/pre-enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...tenantHeader() },
    body: JSON.stringify(fields),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to submit the pre-enrollment'));
  }
  return res.json();
}

/** POST /students/:id/register — convert a pre_enrolled student to registered (Admin/Manager). Always provisions + emails login credentials. */
export async function apiRegisterStudent(
  id: string,
  fields: { programId: string; classId?: string; academicYearId?: string; password?: string },
): Promise<StudentDetail & { credentials: { created: boolean; emailed: boolean } | null }> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(id)}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(fields),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to register the student'));
  }
  return res.json();
}

/** Mirrors contracts/reenrollment.ts (the web app does not import contracts). */
export type ReEnrollLevelMode = 'next' | 'same';
export type ReEnrollPlanStatus =
  | 'ready' | 'final_year' | 'unknown_level' | 'missing_rule' | 'invalid_rule' | 'program_conflict' | 'already_enrolled' | 'not_found';
export interface ReEnrollInput {
  studentIds: string[];
  targetAcademicYearId: string;
  /** Target filière; omitted = the configured one. Accepted only when it has the configured level. */
  programId?: string;
  /** next = the configured next level · same = repeating the year. */
  levelMode?: ReEnrollLevelMode;
  classId?: string;
}
export interface ReEnrollPlanItem {
  studentId: string;
  name: string | null;
  status: ReEnrollPlanStatus;
  from: { programId: string | null; programName: string | null; level: string | null; classId: string | null; className: string | null };
  to: {
    programId: string | null;
    programName: string | null;
    level: string | null;
    classId: string | null;
    className: string | null;
    matchingClasses: number;
    isRedoublant: boolean;
  } | null;
}
export interface ReEnrollResult {
  total: number;
  succeeded: number;
  skipped: number;
  failed: number;
  results: Array<{ id: string; ok: boolean; skipped?: ReEnrollPlanStatus; error?: string; newId?: string }>;
}

async function postReEnroll<T>(path: string, input: ReEnrollInput): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to re-enroll students'));
  }
  return res.json();
}

/** POST /students/re-enroll/preview — where each student would go (filière, niveau, class), nothing written. */
export function apiPreviewReEnroll(input: ReEnrollInput): Promise<{ targetAcademicYearId: string; items: ReEnrollPlanItem[] }> {
  return postReEnroll('/students/re-enroll/preview', input);
}

/** POST /students/re-enroll — batch re-enroll into a new academic year, at the configured next level (Admin/Manager). */
export function apiBatchReEnroll(input: ReEnrollInput): Promise<ReEnrollResult> {
  return postReEnroll('/students/re-enroll', input);
}

// --- Scolarité: level progression (mirrors contracts/reenrollment.ts) --------

export type LevelProgressionStatus = 'configured' | 'end' | 'unconfigured' | 'unavailable';
export interface LevelProgressionRow {
  /** Null for a class label that has no level yet. */
  id: string | null;
  programId: string;
  programName: string | null;
  cycle: string | null;
  /** The class labels that name this level. */
  labels: string[];
  /** False for a level that exists only as the next level of another: no class of the programme is at it. */
  hasClasses: boolean;
  /** A year of the programme without classes (feedbacks #758, #759). */
  implied?: boolean;
  nextLevelId: string | null;
  end: boolean;
  status: LevelProgressionStatus;
}
export type LevelRef = { levelId: string } | { programId: string; label: string };
export interface LevelProgressionRule { source: LevelRef; target?: LevelRef | null; end?: boolean }

async function levelProgressionCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/students/level-progressions${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message ?? translate('Failed to load the level progression'));
  }
  return res.json();
}

/** GET /students/level-progressions — every level of the school with its rule (Admin/Manager). */
export async function apiListLevelProgressions(): Promise<LevelProgressionRow[]> {
  return (await levelProgressionCall<{ levels: LevelProgressionRow[] }>('GET', '')).levels;
}

/** PUT /students/level-progressions — saves several rules together, all or nothing. */
export function apiSaveLevelProgressions(rules: LevelProgressionRule[]): Promise<{ saved: number }> {
  return levelProgressionCall('PUT', '', { rules });
}

/** POST /students/level-progressions/aliases — a class label names an existing level of the same programme. */
export function apiSetLevelAlias(input: { programId: string; label: string; levelId: string }): Promise<{ ok: boolean }> {
  return levelProgressionCall('POST', '/aliases', input);
}

/** POST /students/level-progressions/aliases/remove — detaches a label from its level. */
export function apiRemoveLevelAlias(input: { programId: string; label: string }): Promise<{ ok: boolean }> {
  return levelProgressionCall('POST', '/aliases/remove', input);
}

export interface BatchResult {
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{ id: string; ok: boolean; error?: string }>;
}

/** POST /students/assign-batch — batch-assign a list of students to a class (Pédagogiques "Affectation", Admin/Manager). */
export async function apiAssignStudentsBatch(input: { studentIds: string[]; classId: string }): Promise<BatchResult> {
  const res = await fetch(`${BASE}/students/assign-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to assign students'));
  }
  return res.json();
}

// --- Student requests (document / change / other) ---------------------------

export const STUDENT_REQUEST_TYPES = ['document', 'change', 'other'] as const;
export type StudentRequestType = (typeof STUDENT_REQUEST_TYPES)[number];
export const STUDENT_REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type StudentRequestStatus = (typeof STUDENT_REQUEST_STATUSES)[number];

export interface StudentRequest {
  id: string;
  studentId: string;
  studentName: string | null;
  type: StudentRequestType;
  message: string | null;
  status: StudentRequestStatus;
  adminResponse: string | null;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** GET /students/requests — the admin queue (Admin/Manager only). */
export async function apiListStudentRequests(filters?: {
  status?: StudentRequestStatus;
  studentId?: string;
  type?: StudentRequestType;
}): Promise<StudentRequest[]> {
  const qs = new URLSearchParams();
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.studentId) qs.set('studentId', filters.studentId);
  if (filters?.type) qs.set('type', filters.type);
  const q = qs.toString();
  const res = await fetch(`${BASE}/students/requests${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load student requests'));
  }
  return (await res.json()).requests as StudentRequest[];
}

/** GET /students/:id/requests — one student's request history. */
export async function apiStudentRequests(studentId: string): Promise<StudentRequest[]> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(studentId)}/requests`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load requests'));
  }
  return (await res.json()).requests as StudentRequest[];
}

/** POST /students/:id/requests — a student submits a request. */
export async function apiCreateStudentRequest(studentId: string, type: StudentRequestType, message?: string): Promise<StudentRequest> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(studentId)}/requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ type, ...(message ? { message } : {}) }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to submit the request'));
  }
  return (await res.json()).request as StudentRequest;
}

/** PATCH /students/requests/:id — an Admin answers (status + free-text response). */
export async function apiUpdateStudentRequest(
  id: string,
  patch: { status?: StudentRequestStatus; adminResponse?: string | null },
): Promise<StudentRequest> {
  const res = await fetch(`${BASE}/students/requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to update the request'));
  }
  return (await res.json()).request as StudentRequest;
}

// --- Complaints (Réclamations, Pédagogiques) --------------------------------

export const COMPLAINT_TYPES = ['course', 'teacher', 'facility', 'other'] as const;
export type ComplaintType = (typeof COMPLAINT_TYPES)[number];
/** Who a complaint is addressed to — mirrors COMPLAINT_RECIPIENTS in contracts. */
export const COMPLAINT_RECIPIENTS = ['administration', 'pedagogique'] as const;
export type ComplaintRecipient = (typeof COMPLAINT_RECIPIENTS)[number];
export const COMPLAINT_STATUSES = ['open', 'in_progress', 'resolved'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export interface Complaint {
  id: string;
  studentId: string;
  studentName: string | null;
  type: ComplaintType;
  subject: string;
  message: string;
  courseId: string | null;
  courseName: string | null;
  teacherId: string | null;
  teacherName: string | null;
  recipient: ComplaintRecipient;
  status: ComplaintStatus;
  response: string | null;
  respondedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

async function complaintError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /complaints — Admin/Manager/Teacher see all (optionally filtered); a Student sees only their own. */
export async function apiListComplaints(filters?: { status?: ComplaintStatus; type?: ComplaintType; recipient?: ComplaintRecipient }): Promise<Complaint[]> {
  const qs = new URLSearchParams();
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.type) qs.set('type', filters.type);
  if (filters?.recipient) qs.set('recipient', filters.recipient);
  const q = qs.toString();
  const res = await fetch(`${BASE}/complaints${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return complaintError(res, msg('Failed to load complaints'));
  return (await res.json()).complaints as Complaint[];
}

/** POST /complaints — a Student submits their own (studentId is derived server-side for a Student caller); staff may pass studentId explicitly. */
export async function apiCreateComplaint(input: { studentId?: string; type: ComplaintType; subject: string; message: string; courseId?: string; teacherId?: string; recipient?: ComplaintRecipient }): Promise<Complaint> {
  const res = await fetch(`${BASE}/complaints`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return complaintError(res, msg('Failed to submit the complaint'));
  return (await res.json()).complaint as Complaint;
}

/** PATCH /complaints/:id — Admin/Manager/Teacher respond and/or change status. respondedBy is stamped server-side. */
export async function apiUpdateComplaint(id: string, patch: { status?: ComplaintStatus; response?: string | null; recipient?: ComplaintRecipient }): Promise<Complaint> {
  const res = await fetch(`${BASE}/complaints/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(patch) });
  if (!res.ok) return complaintError(res, msg('Failed to update the complaint'));
  return (await res.json()).complaint as Complaint;
}

// --- Re-enrolment -------------------------------------------------------------

/** POST /students/:id/enroll — re-enrol a student into an academic year (copies the record). */
export async function apiReenrollStudent(studentId: string, academicYearId: string): Promise<Student> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(studentId)}/enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ academicYearId }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to re-enrol the student'));
  }
  return (await res.json()).student as Student;
}

/** GET /students/:id/enrollments — the whole re-enrolment chain (oldest → newest). */
export async function apiStudentEnrollments(studentId: string): Promise<Student[]> {
  const res = await fetch(`${BASE}/students/${encodeURIComponent(studentId)}/enrollments`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load the enrolment history'));
  }
  return (await res.json()).enrollments as Student[];
}

// --- Teachers ---------------------------------------------------------------

export interface Teacher {
  id: string;
  name: string;
  email: string;
  subject: string | null;
  created_at: string;
  updated_at: string;
  /** Academic years the teacher is on file for (membership; present on list rows). */
  academic_year_ids?: string[];
}

/** Shared error unwrap for the teacher calls (also clears the session on 401). */
async function teacherError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** Server-side filters for GET /teachers (narrowed in the plugin's WHERE clause). */
export interface TeacherListQuery {
  name?: string;
  type?: string;
  specialization?: string;
  isActive?: boolean;
  /** Only teachers on file for this academic year; omit for the whole directory. */
  academicYearId?: string;
}

/** GET /teachers — this tenant's teachers, optionally filtered server-side. */
export async function apiListTeachers(filters?: TeacherListQuery): Promise<Teacher[]> {
  const qs = new URLSearchParams();
  if (filters?.name) qs.set('name', filters.name);
  if (filters?.type) qs.set('type', filters.type);
  if (filters?.specialization) qs.set('specialization', filters.specialization);
  if (filters?.isActive !== undefined) qs.set('isActive', String(filters.isActive));
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/teachers${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return teacherError(res, msg('Failed to load teachers'));
  return (await res.json()).teachers as Teacher[];
}

/** POST /teachers — create a teacher in this tenant. */
export async function apiCreateTeacher(name: string, email: string, subject: string, academicYearId?: string, type?: string): Promise<Teacher> {
  const res = await fetch(`${BASE}/teachers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ name, email, subject: subject || undefined, ...(type ? { type } : {}), ...(academicYearId ? { academicYearId } : {}) }),
  });
  if (!res.ok) return teacherError(res, msg('Failed to create teacher'));
  return (await res.json()).teacher as Teacher;
}

/** POST /teachers/enroll-year — carry teachers into an academic year (membership only). */
export async function apiEnrollTeachersInYear(input: { teacherIds: string[]; academicYearId: string }): Promise<{ enrolled: number; alreadyEnrolled: number }> {
  const res = await fetch(`${BASE}/teachers/enroll-year`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return teacherError(res, msg('Failed to carry teachers over'));
  return (await res.json()) as { enrolled: number; alreadyEnrolled: number };
}

/** DELETE /teachers/:id/years/:yearId — take a teacher off a year's file (the record stays). */
export async function apiUnenrollTeacherFromYear(id: string, academicYearId: string): Promise<void> {
  const res = await fetch(`${BASE}/teachers/${id}/years/${academicYearId}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await teacherError(res, msg('Failed to remove the teacher from this year'));
}

/** PATCH /teachers/:id — update the given fields of a teacher. */
/**
 * The full teacher record, as returned by GET /teachers/:id.
 *
 * A superset of `Teacher` (which is what the LIST returns). The list stays
 * narrow because it feeds pickers everywhere and is what scoped roles reach;
 * these extra columns come back only from the single-record read.
 */
export interface TeacherDetail extends Teacher {
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  specialization: string | null;
  photo: string | null;
  is_active: boolean | null;
  type: string | null;
  title: string | null;
  email_pro: string | null;
  qualification: string | null;
  program_id: string | null;
  deleted_at: string | null;
}

export interface TeacherFileMeta {
  id: string;
  title: string | null;
  kind: 'cv' | 'file' | string;
  filename: string;
  mime: string;
  size: number;
  uploadedBy: string | null;
  createdAt: string;
}

async function teacherFileError(res: Response): Promise<never> {
  handleUnauthorized(res);
  const b = (await res.json().catch(() => ({}))) as { message?: string | string[] };
  throw new Error((Array.isArray(b.message) ? b.message[0] : b.message) ?? translate('Failed to load file'));
}

/** GET /teachers/:id/files — CV and other files, without the bytes. */
export async function apiListTeacherFiles(teacherId: string): Promise<TeacherFileMeta[]> {
  const res = await fetch(`${BASE}/teachers/${encodeURIComponent(teacherId)}/files`, { headers: authHeader() });
  if (!res.ok) return teacherFileError(res);
  return ((await res.json()).files ?? []) as TeacherFileMeta[];
}

export async function apiAddTeacherFile(teacherId: string, input: { title: string; kind: 'cv' | 'file'; filename: string; base64: string }): Promise<TeacherFileMeta> {
  const res = await fetch(`${BASE}/teachers/${encodeURIComponent(teacherId)}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return teacherFileError(res);
  return (await res.json()).file as TeacherFileMeta;
}

export async function apiSetTeacherFileKind(teacherId: string, fileId: string, kind: 'cv' | 'file'): Promise<TeacherFileMeta> {
  const res = await fetch(`${BASE}/teachers/${encodeURIComponent(teacherId)}/files/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ kind }),
  });
  if (!res.ok) return teacherFileError(res);
  return (await res.json()).file as TeacherFileMeta;
}

export async function apiDeleteTeacherFile(teacherId: string, fileId: string): Promise<void> {
  const res = await fetch(`${BASE}/teachers/${encodeURIComponent(teacherId)}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) return teacherFileError(res);
}

export async function apiOpenTeacherFile(teacherId: string, fileId: string): Promise<void> {
  const res = await fetch(`${BASE}/teachers/${encodeURIComponent(teacherId)}/files/${encodeURIComponent(fileId)}`, { headers: authHeader() });
  if (!res.ok) return teacherFileError(res);
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** GET /teachers/:id — the full record for the detail page. */
export async function apiGetTeacher(id: string): Promise<TeacherDetail> {
  const res = await fetch(`${BASE}/teachers/${id}`, { headers: authHeader() });
  if (!res.ok) return teacherError(res, msg('Failed to load teacher'));
  return (await res.json()).teacher as TeacherDetail;
}

/** GET /teachers/export — every column for every teacher (Admin/Manager only). */
export async function apiExportTeachers(): Promise<TeacherDetail[]> {
  const res = await fetch(`${BASE}/teachers/export`, { headers: authHeader() });
  if (!res.ok) return teacherError(res, msg('Failed to export teachers'));
  return (await res.json()).teachers as TeacherDetail[];
}

export async function apiUpdateTeacher(
  id: string,
  patch: Record<string, unknown>,
): Promise<TeacherDetail> {
  const res = await fetch(`${BASE}/teachers/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return teacherError(res, msg('Failed to update teacher'));
  return (await res.json()).teacher as TeacherDetail;
}

/** DELETE /teachers/:id — remove a teacher. */
export async function apiDeleteTeacher(id: string): Promise<void> {
  const res = await fetch(`${BASE}/teachers/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await teacherError(res, msg('Failed to delete teacher'));
}

// --- Courses ----------------------------------------------------------------

/** One of a course's teachers. `name` is null when the teacher record is gone. */
export interface CourseTeacherRef {
  id: string;
  name: string | null;
}

/** Every name of a course's teachers, ready to render ('—' when nobody teaches it). */
export function courseTeacherNames(c: Course): string {
  const named = (c.teachers ?? []).map((t) => t.name).filter((n): n is string => !!n);
  return named.length > 0 ? named.join(', ') : '';
}

export interface Course {
  id: string;
  name: string;
  code: string;
  description: string | null;
  credits: number;
  /**
   * Every teacher of this course (0..N) — the source of truth. `teacher_id` /
   * `teacher_name` below are the FIRST of these, kept by the server so older
   * single-teacher screens keep working; prefer this array in new code.
   */
  teachers: CourseTeacherRef[];
  teacher_id: string | null;
  teacher_name: string | null;
  program_id: string | null;
  module_id: string | null;
  module_name: string | null;
  program_name: string | null;
  hours_per_week: number | null;
  type: string | null;
  coefficient: number | null;
  academic_year_id: string | null;
  semester: string | null;
  level: string | null;
  heures_cours: number | null;
  heures_tp: number | null;
  heures_projet: number | null;
  heures_travail_personnel: number | null;
  regime: string | null;
  objectives: string | null;
  learning_outcomes: string | null;
  teaching_methods: string | null;
  bibliography: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseInput {
  name: string;
  code: string;
  description?: string | null;
  credits: number;
  /** Legacy single teacher — equivalent to a one-element `teacherIds`. */
  teacherId?: string | null;
  /** Replaces the whole set of teachers; `[]` clears it. Wins over `teacherId`. */
  teacherIds?: string[];
  programId?: string | null;
  moduleId?: string | null;
  hoursPerWeek?: number | null;
  type?: string | null;
  coefficient?: number | null;
  academicYearId?: string | null;
  semester?: string | null;
  level?: string | null;
  heuresCours?: number | null;
  heuresTp?: number | null;
  heuresProjet?: number | null;
  heuresTravailPersonnel?: number | null;
  regime?: string | null;
  objectives?: string | null;
  learningOutcomes?: string | null;
  teachingMethods?: string | null;
  bibliography?: string | null;
}

async function courseError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /courses — this tenant's courses (teacher + module names resolved via the bus). */
export async function apiListCourses(filters?: { academicYearId?: string; name?: string; type?: string; moduleId?: string; teacherId?: string }): Promise<Course[]> {
  const qs = new URLSearchParams();
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  if (filters?.name) qs.set('name', filters.name);
  if (filters?.type) qs.set('type', filters.type);
  if (filters?.moduleId) qs.set('moduleId', filters.moduleId);
  if (filters?.teacherId) qs.set('teacherId', filters.teacherId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/courses${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return courseError(res, msg('Failed to load courses'));
  return (await res.json()).courses as Course[];
}

/** GET /courses/:id — one course (with the teacher name resolved via the bus). */
export async function apiGetCourse(id: string): Promise<Course> {
  const res = await fetch(`${BASE}/courses/${id}`, { headers: authHeader() });
  if (!res.ok) return courseError(res, msg('Failed to load course'));
  return (await res.json()).course as Course;
}

/** POST /courses — create a course. */
export async function apiCreateCourse(input: CourseInput): Promise<Course> {
  const res = await fetch(`${BASE}/courses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return courseError(res, msg('Failed to create course'));
  return (await res.json()).course as Course;
}

/** PATCH /courses/:id — update the given fields of a course. */
export async function apiUpdateCourse(id: string, patch: Partial<CourseInput>): Promise<Course> {
  const res = await fetch(`${BASE}/courses/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return courseError(res, msg('Failed to update course'));
  return (await res.json()).course as Course;
}

/** DELETE /courses/:id — remove a course. */
export async function apiDeleteCourse(id: string): Promise<void> {
  const res = await fetch(`${BASE}/courses/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await courseError(res, msg('Failed to delete course'));
}

// --- Classes ----------------------------------------------------------------

export interface ClassItem {
  id: string;
  course_id: string;
  teacher_id: string;
  name: string;
  start_date: string;
  end_date: string;
  capacity: number;
  schedule: string | null;
  hours_per_week: number;
  course_name: string | null;
  teacher_name: string | null;
  student_count: number;
  /** How many SUBJECTS the class takes — one per (class, course) assignment. */
  course_count: number;
  // The academic year this group belongs to. Real classes carry one too now;
  // rows created before that are null and appear under every year.
  academic_year_id: string | null;
  // The programme (filière/specialité) + year level (e.g. "2ème année") this
  // class belongs to — its own columns, independent of course_id (a class is
  // not tied to a single subject). Name resolved server-side. Null when unset.
  program_id: string | null;
  program_name: string | null;
  level: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClassInput {
  // A class is a GROUP following a programme: the subjects it takes — each with
  // its own responsible teacher — are assigned afterwards (apiAssignCourseTeacher)
  // and live in classes__class_course_teacher. These two remain only as the
  // server-side MIRROR of the first such subject.
  courseId?: string;
  teacherId?: string;
  name: string;
  // Optional: the academic year scopes a class now (the header selector), and
  // the server fills the underlying NOT NULL date columns from that year.
  startDate?: string;
  endDate?: string;
  capacity: number;
  schedule?: string | null;
  hoursPerWeek?: number;
  // The class's own programme (filière) + year level — independent of
  // courseId, since a class is not tied to a single subject.
  programId?: string | null;
  level?: string | null;
  academicYearId?: string | null;
}

export interface RosterStudent {
  id: string;
  name: string | null;
  email: string | null;
  enrolled_at: string;
  /** Name parts, for ordering by first or last name (feedback #551). */
  first_name?: string | null;
  last_name?: string | null;
}

async function classError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  // Feedback #633: the server refuses a second class of the same name in a filière and year.
  if (res.status === 409 && /already exists/.test(String(body.message ?? ''))) {
    throw new Error(translate(msg('A class with this name already exists in this filière for this year.')));
  }
  throw new Error(body.message ?? translate(fallback));
}

/** GET /classes — this tenant's classes (course + teacher names + roster count resolved server-side). */
export async function apiListClasses(academicYearId?: string): Promise<ClassItem[]> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/classes${qs}`, { headers: authHeader() });
  if (!res.ok) return classError(res, msg('Failed to load classes'));
  return (await res.json()).classes as ClassItem[];
}

/** GET /classes/:id — a single class (course + teacher names + roster count resolved server-side). */
export async function apiGetClass(id: string): Promise<ClassItem> {
  const res = await fetch(`${BASE}/classes/${id}`, { headers: authHeader() });
  if (!res.ok) return classError(res, msg('Failed to load class'));
  return (await res.json()).class as ClassItem;
}

/** POST /classes — create a class. */
export async function apiCreateClass(input: ClassInput): Promise<ClassItem> {
  const res = await fetch(`${BASE}/classes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return classError(res, msg('Failed to create class'));
  return (await res.json()).class as ClassItem;
}

/** PATCH /classes/:id — update the given fields of a class. */
export async function apiUpdateClass(id: string, patch: Partial<ClassInput>): Promise<ClassItem> {
  const res = await fetch(`${BASE}/classes/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return classError(res, msg('Failed to update class'));
  return (await res.json()).class as ClassItem;
}

/** DELETE /classes/:id — remove a class (and its enrollments). */
export async function apiDeleteClass(id: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await classError(res, msg('Failed to delete class'));
}

/** GET /classes/:id/students — the roster (student names resolved via the bus). */
export async function apiGetClassStudents(id: string): Promise<RosterStudent[]> {
  const res = await fetch(`${BASE}/classes/${id}/students`, { headers: authHeader() });
  if (!res.ok) return classError(res, msg('Failed to load roster'));
  return (await res.json()).students as RosterStudent[];
}

/** POST /classes/:id/students — enroll a student (enforces capacity + no duplicates). */
export async function apiEnrollStudent(id: string, studentId: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/${id}/students`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ studentId }),
  });
  if (!res.ok) await classError(res, msg('Failed to enroll student'));
}

/** DELETE /classes/:id/students/:studentId — unenroll a student. */
export async function apiUnenrollStudent(id: string, studentId: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/${id}/students/${studentId}`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) await classError(res, msg('Failed to unenroll student'));
}

// Course-teacher assignments — who teaches which course for a class/cohort,
// with an optional per-course CC formula + semester override.
export interface CourseTeacherAssignment {
  id: string;
  classId: string;
  className: string | null;
  courseId: string;
  courseName: string | null;
  teacherId: string;
  teacherName: string | null;
  ccFormula: string | null;
  semester: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * GET /classes/course-teachers — every course-teacher assignment in the school.
 * Scoped server-side; the per-class call below is the same data for one class.
 */
export async function apiListAllCourseTeachers(courseId?: string): Promise<CourseTeacherAssignment[]> {
  const q = courseId ? `?courseId=${encodeURIComponent(courseId)}` : '';
  const res = await fetch(`${BASE}/classes/course-teachers${q}`, { headers: authHeader() });
  if (!res.ok) return classError(res, msg('Failed to load course assignments'));
  return (await res.json()).assignments as CourseTeacherAssignment[];
}

/** GET /classes/:id/course-teachers — this class/cohort's course-teacher assignments. */
export async function apiListCourseTeachers(id: string): Promise<CourseTeacherAssignment[]> {
  const res = await fetch(`${BASE}/classes/${id}/course-teachers`, { headers: authHeader() });
  if (!res.ok) return classError(res, msg('Failed to load course assignments'));
  return (await res.json()).assignments as CourseTeacherAssignment[];
}

/** POST /classes/:id/course-teachers — assign (or reassign) a teacher to a course for this class. */
export async function apiAssignCourseTeacher(id: string, input: { courseId: string; teacherId: string; ccFormula?: string | null; semester?: string | null }): Promise<CourseTeacherAssignment> {
  const res = await fetch(`${BASE}/classes/${id}/course-teachers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return classError(res, msg('Failed to assign teacher'));
  return (await res.json()).assignment as CourseTeacherAssignment;
}

/** PATCH /classes/:id/course-teachers/:courseId/cc-formula — the subject's CC formula for this class (its teacher, or an Admin). */
export async function apiSetSubjectCcFormula(id: string, courseId: string, ccFormula: string | null): Promise<CourseTeacherAssignment> {
  const res = await fetch(`${BASE}/classes/${id}/course-teachers/${courseId}/cc-formula`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ ccFormula }),
  });
  if (!res.ok) return classError(res, msg('Failed to save the CC formula'));
  return (await res.json()).assignment as CourseTeacherAssignment;
}

/** DELETE /classes/:id/course-teachers/:courseId — remove a course-teacher assignment. */
export async function apiRemoveCourseTeacher(id: string, courseId: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/${id}/course-teachers/${courseId}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await classError(res, msg('Failed to remove assignment'));
}

// --- Grades -----------------------------------------------------------------

export type GradeCategory = 'cc' | 'tp' | 'ds' | 'exam' | 'rattrapage' | 'project' | 'final';
export interface Grade {
  id: string;
  class_id: string;
  student_id: string;
  value: number;
  type: string | null;
  category: GradeCategory;
  coefficient: number;
  date: string;
  teacher_id: string | null;
  class_name: string | null;
  course_name: string | null;
  student_name: string | null;
  teacher_name: string | null;
  academic_year_id: string | null;
  course_id: string | null;
  semester: string | null;
  cc_details: Record<string, number | string> | null;
  exam_absent: boolean;
  exam_absence_reason: string | null;
  ds_absent: boolean;
  ds_absence_reason: string | null;
  validated: boolean;
  created_at: string;
  updated_at: string;
}

export interface BulkGradeItem {
  studentId: string;
  value: number;
  coefficient?: number;
}

async function gradeError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /grades/class/:classId — all grades for a class (names resolved via bus). */
export async function apiGradesByClass(classId: string, academicYearId?: string): Promise<Grade[]> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/grades/class/${classId}${qs}`, { headers: authHeader() });
  if (!res.ok) return gradeError(res, msg('Failed to load class grades'));
  return (await res.json()).grades as Grade[];
}

/** GET /grades/student/:studentId — all grades for a student. */
export async function apiGradesByStudent(studentId: string, academicYearId?: string): Promise<Grade[]> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/grades/student/${studentId}${qs}`, { headers: authHeader() });
  if (!res.ok) return gradeError(res, msg('Failed to load student grades'));
  return (await res.json()).grades as Grade[];
}

/** POST /grades/bulk — enter many grades for one class at once. */
export async function apiBulkCreateGrades(input: {
  classId: string;
  /** The subject (course) graded — one class takes many (feedback #439). */
  courseId?: string;
  type?: string;
  category?: GradeCategory;
  semester?: string;
  teacherId?: string;
  academicYearId?: string;
  grades: BulkGradeItem[];
}): Promise<{ grades: Grade[]; count: number }> {
  const res = await fetch(`${BASE}/grades/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return gradeError(res, msg('Failed to save grades'));
  return res.json();
}

/** PATCH /grades/:id — update a grade. */
export async function apiUpdateGrade(
  id: string,
  patch: { value?: number; coefficient?: number; type?: string | null; category?: GradeCategory },
): Promise<Grade> {
  const res = await fetch(`${BASE}/grades/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return gradeError(res, msg('Failed to update grade'));
  return (await res.json()).grade as Grade;
}

/** DELETE /grades/:id — remove a grade. */
export async function apiDeleteGrade(id: string): Promise<void> {
  const res = await fetch(`${BASE}/grades/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await gradeError(res, msg('Failed to delete grade'));
}

export interface AverageEntry {
  classId: string;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  semester: string | null;
  ccAverage: number | null;
  tpAverage: number | null;
  examAverage: number | null;
  rattrapageAverage: number | null;
  finalAverage: number | null;
  formula: string;
  grades: number;
}
export interface StudentAverages {
  studentId: string;
  studentName: string | null;
  academicYearId: string | null;
  perClass: AverageEntry[];
  semesterAverage: number | null;
  overallAverage: number | null;
}
export interface ClassAverageRow {
  studentId: string;
  studentName: string | null;
  finalAverage: number | null;
}
export interface ClassAverage {
  classId: string;
  className: string | null;
  courseName: string | null;
  formula: string;
  students: ClassAverageRow[];
  classAverage: number | null;
}
export interface Publication {
  classId: string;
  published: boolean;
  publishedAt: string | null;
  updatedAt: string;
}

/** GET /grades?filters — filtered grade list (studentId/courseId/classId/type/category/semester). */
export async function apiListGrades(filters?: { studentId?: string; courseId?: string; classId?: string; type?: string; category?: GradeCategory; semester?: string }, academicYearId?: string): Promise<Grade[]> {
  const qs = new URLSearchParams();
  if (filters?.studentId) qs.set('studentId', filters.studentId);
  if (filters?.courseId) qs.set('courseId', filters.courseId);
  if (filters?.classId) qs.set('classId', filters.classId);
  if (filters?.type) qs.set('type', filters.type);
  if (filters?.category) qs.set('category', filters.category);
  if (filters?.semester) qs.set('semester', filters.semester);
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/grades${suffix}`, { headers: authHeader() });
  if (!res.ok) return gradeError(res, msg('Failed to load grades'));
  return (await res.json()).grades as Grade[];
}

/** POST /grades/averages/student — compute a student's averages (optional year/semester). */
export async function apiStudentAverages(input: { studentId: string; academicYearId?: string; semester?: string }): Promise<StudentAverages> {
  const res = await fetch(`${BASE}/grades/averages/student`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return gradeError(res, msg('Failed to compute averages'));
  return (await res.json()).averages as StudentAverages;
}

/** POST /grades/class/:classId/averages — per-student finals + class average. */
export async function apiClassAverage(classId: string, academicYearId?: string): Promise<ClassAverage> {
  const res = await fetch(`${BASE}/grades/class/${classId}/averages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ ...(academicYearId ? { academicYearId } : {}) }),
  });
  if (!res.ok) return gradeError(res, msg('Failed to compute class average'));
  return (await res.json()).classAverage as ClassAverage;
}

/** POST /grades/publish — publish/unpublish a class's results. */
export async function apiPublishResults(classId: string, published: boolean): Promise<Publication> {
  const res = await fetch(`${BASE}/grades/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ classId, published }),
  });
  if (!res.ok) return gradeError(res, msg('Failed to update publication'));
  return (await res.json()).publication as Publication;
}

/** GET /grades/publication?classId= — publication state. */
export async function apiGetPublication(classId?: string): Promise<Publication[]> {
  const qs = classId ? `?classId=${encodeURIComponent(classId)}` : '';
  const res = await fetch(`${BASE}/grades/publication${qs}`, { headers: authHeader() });
  if (!res.ok) return gradeError(res, msg('Failed to load publication state'));
  return (await res.json()).publications as Publication[];
}

/** GET /documents/pdf/grade-report?studentId=&semester= — live grade report PDF. */
export function gradeReportPdfUrl(studentId: string, semester?: string): string {
  const qs = new URLSearchParams({ studentId });
  if (semester) qs.set('semester', semester);
  return `${BASE}/documents/pdf/grade-report?${qs}`;
}

/** Weighted average of a set of grades: Σ(value·coef) / Σ(coef). */
export function weightedAverage(grades: Grade[]): number | null {
  if (grades.length === 0) return null;
  const totalCoef = grades.reduce((s, g) => s + g.coefficient, 0);
  if (totalCoef === 0) return null;
  return grades.reduce((s, g) => s + g.value * g.coefficient, 0) / totalCoef;
}

// --- Transcripts ------------------------------------------------------------

export interface TranscriptGrade {
  value: number;
  coefficient: number;
  type: string | null;
  /** The mark's subject; absent on transcripts generated before feedback #538. */
  courseName?: string | null;
}
export interface TranscriptClassEntry {
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  grades: TranscriptGrade[];
  average: number;
  /** The subjects' final marks and coefficients (feedback #717); absent on older transcripts. */
  subjects?: Array<{ courseName: string | null; coefficient: number | null; average: number | null }>;
}
export interface TranscriptData {
  student: { id: string; name: string | null; email: string | null };
  classes: TranscriptClassEntry[];
  overallAverage: number | null;
  totalCredits?: number;
}
export interface Transcript {
  id: string;
  studentId: string;
  studentName: string | null;
  generatedAt: string;
  data: TranscriptData;
  downloadUrl?: string | null;
}

async function transcriptError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /transcripts — all transcripts (admin). */
export async function apiListTranscripts(): Promise<Transcript[]> {
  const res = await fetch(`${BASE}/transcripts`, { headers: authHeader() });
  if (!res.ok) return transcriptError(res, msg('Failed to load transcripts'));
  return (await res.json()).transcripts as Transcript[];
}

/** GET /transcripts/student/:studentId — a student's transcripts. */
export async function apiTranscriptsByStudent(studentId: string): Promise<Transcript[]> {
  const res = await fetch(`${BASE}/transcripts/student/${studentId}`, { headers: authHeader() });
  if (!res.ok) return transcriptError(res, msg('Failed to load transcripts'));
  return (await res.json()).transcripts as Transcript[];
}

/** GET /transcripts/:id — one transcript. */
export async function apiGetTranscript(id: string): Promise<Transcript> {
  const res = await fetch(`${BASE}/transcripts/${id}`, { headers: authHeader() });
  if (!res.ok) return transcriptError(res, msg('Failed to load transcript'));
  return (await res.json()).transcript as Transcript;
}

/** POST /transcripts — generate a transcript for a student. */
export async function apiGenerateTranscript(input: {
  studentId: string;
  classIds?: string[];
  includeDetails?: boolean;
}): Promise<Transcript> {
  const res = await fetch(`${BASE}/transcripts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return transcriptError(res, msg('Failed to generate transcript'));
  return (await res.json()).transcript as Transcript;
}

/** DELETE /transcripts/:id — remove a transcript. */
export async function apiDeleteTranscript(id: string): Promise<void> {
  const res = await fetch(`${BASE}/transcripts/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await transcriptError(res, msg('Failed to delete transcript'));
}

// --- Attendance -------------------------------------------------------------

export type AttendanceStatus = 'present' | 'absent';

export interface AttendanceRecordEntry {
  studentId: string;
  studentName: string | null;
  status: AttendanceStatus;
  justified: boolean;
  notes: string | null;
  duration: string | null;
}

export interface AttendanceHistoryEntry {
  sessionId: string;
  studentId: string;
  studentName: string | null;
  classId: string;
  className: string | null;
  date: string;
  time: string | null;
  status: AttendanceStatus;
  justified: boolean;
  notes: string | null;
  duration: string | null;
}
export interface AttendanceSession {
  id: string;
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  date: string;
  time: string | null;
  academicYearId: string | null;
  seanceId?: string | null;
  records: AttendanceRecordEntry[];
  presentCount: number;
  absentCount: number;
}

async function attendanceError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /attendance/sessions?classId= — sessions (optionally for one class). */
export async function apiListSessions(filters?: { classId?: string; academicYearId?: string; seanceId?: string; from?: string; to?: string }): Promise<AttendanceSession[]> {
  const qs = new URLSearchParams();
  if (filters?.classId) qs.set('classId', filters.classId);
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  if (filters?.seanceId) qs.set('seanceId', filters.seanceId);
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  const q = qs.toString();
  const res = await fetch(`${BASE}/attendance/sessions${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, msg('Failed to load sessions'));
  return (await res.json()).sessions as AttendanceSession[];
}

/** GET /attendance/sessions/today?teacherId= — today's sessions (optionally for one teacher). */
export async function apiTodaySessions(teacherId?: string): Promise<AttendanceSession[]> {
  const qs = teacherId ? `?teacherId=${encodeURIComponent(teacherId)}` : '';
  const res = await fetch(`${BASE}/attendance/sessions/today${qs}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, msg('Failed to load today'));
  return (await res.json()).sessions as AttendanceSession[];
}

/** POST /attendance/sessions — create a session for a class on a date. */
export async function apiCreateSession(input: {
  classId: string;
  date: string;
  time?: string;
  teacherId?: string;
  academicYearId?: string;
  /** The planning séance this roll call is for (one session per séance per day). */
  seanceId?: string;
}): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return attendanceError(res, msg('Failed to create session'));
  return (await res.json()).session as AttendanceSession;
}

/** GET /attendance/sessions/:id — one session with its records. */
export async function apiGetSession(id: string): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions/${id}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, msg('Failed to load session'));
  return (await res.json()).session as AttendanceSession;
}

/** POST /attendance/sessions/:id/mark — bulk-mark present students (others absent). */
export async function apiMarkAttendance(id: string, presentStudentIds: string[]): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions/${id}/mark`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ presentStudentIds }),
  });
  if (!res.ok) return attendanceError(res, msg('Failed to save attendance'));
  return (await res.json()).session as AttendanceSession;
}

/** PATCH /attendance/sessions/:id/records/:studentId — change status and/or annotate (justified/notes/duration). */
export async function apiUpdateRecord(
  id: string,
  studentId: string,
  patch: { status?: AttendanceStatus; justified?: boolean; notes?: string | null; duration?: string | null },
): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions/${id}/records/${studentId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return attendanceError(res, msg('Failed to update record'));
  return (await res.json()).session as AttendanceSession;
}

/** GET /attendance/students/:studentId — a student's attendance history. */
export async function apiAttendanceByStudent(studentId: string, filters?: { academicYearId?: string }): Promise<AttendanceSession[]> {
  const qs = new URLSearchParams();
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/attendance/students/${studentId}${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, msg('Failed to load history'));
  return (await res.json()).sessions as AttendanceSession[];
}

export interface AttendanceStats {
  totalSessions: number;
  totalRecords: number;
  overallRate: number | null;
  statusDistribution: { present: number; absent: number };
  monthlyTrend: Array<{ month: string; present: number; absent: number }>;
  dayOfWeekBreakdown: Array<{ dow: number; present: number; absent: number }>;
  byClass: Array<{ classId: string; className: string | null; present: number; absent: number; rate: number | null }>;
  byCourse: Array<{ courseName: string; present: number; absent: number; rate: number | null }>;
  atRisk: Array<{ studentId: string; studentName: string | null; absentCount: number; totalCount: number; rate: number }>;
  perfectAttendance: Array<{ studentId: string; studentName: string | null; totalCount: number }>;
}

/** GET /attendance/stats — institution-wide attendance analytics (staff only). */
export async function apiAttendanceStats(filters?: { from?: string; to?: string; classId?: string; academicYearId?: string }): Promise<AttendanceStats> {
  const qs = new URLSearchParams();
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  if (filters?.classId) qs.set('classId', filters.classId);
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/attendance/stats${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, msg('Failed to load attendance analytics'));
  return (await res.json()).stats as AttendanceStats;
}

/** GET /attendance/history — the searchable absence log (defaults to absences, across classes/dates). */
export async function apiAttendanceHistory(filters?: { from?: string; to?: string; classId?: string; search?: string; justified?: boolean }): Promise<AttendanceHistoryEntry[]> {
  const qs = new URLSearchParams();
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  if (filters?.classId) qs.set('classId', filters.classId);
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.justified !== undefined) qs.set('justified', String(filters.justified));
  const q = qs.toString();
  const res = await fetch(`${BASE}/attendance/history${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, msg('Failed to load attendance history'));
  return (await res.json()).entries as AttendanceHistoryEntry[];
}

// --- Exams ------------------------------------------------------------------

export interface Exam {
  id: string;
  classId: string;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  teacherName: string | null;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string | null;
  roomId: string | null;
  roomName: string | null;
  invigilators: string[];
  invigilatorNames: string[];
  coefficient: number;
  description: string | null;
  academicYearId: string | null;
  semester: string | null;
  session: string;
  status: string;
  /** 'ds' or 'exam'; null on an exam scheduled before the choice existed. */
  examType: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ExamSeat {
  examId: string;
  studentId: string;
  studentName: string | null;
  seatNumber: number;
}
export interface ExamAbsence {
  examId: string;
  studentId: string;
  studentName: string | null;
  reason: string | null;
  markedAt: string;
}

export interface ExamInput {
  classId: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  room?: string | null;
  roomId?: string | null;
  invigilators?: string[];
  coefficient?: number;
  description?: string | null;
  academicYearId?: string;
  courseId?: string | null;
  semester?: string;
  session?: string;
  status?: string;
  /** 'ds' or 'exam'; required to schedule an exam. */
  examType?: string;
}

async function examError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

// --- Affectations de groupes (feedback #505) ----------------------------------

export type GroupAssignmentKind = 'ds' | 'exam' | 'retake' | 'other';
export interface GroupAssignmentStudent { studentId: string; studentName: string | null }
export interface GroupAssignmentGroup {
  id: string;
  position: number;
  roomId: string | null;
  roomName: string | null;
  roomCapacity: number | null;
  overCapacity: boolean;
  students: GroupAssignmentStudent[];
}
export interface GroupAssignmentSummary {
  id: string;
  label: string;
  kind: GroupAssignmentKind;
  startDate: string | null;
  endDate: string | null;
  classId: string;
  className: string | null;
  academicYearId: string | null;
  groupCount: number;
  studentCount: number;
}
export interface GroupAssignment extends Omit<GroupAssignmentSummary, 'groupCount' | 'studentCount'> {
  groups: GroupAssignmentGroup[];
}
export interface GroupAssignmentInput {
  label: string;
  kind: GroupAssignmentKind;
  startDate?: string | null;
  endDate?: string | null;
  classId: string;
  groupCount: number;
  academicYearId?: string;
}

async function groupApi<T>(method: string, path: string, body: unknown, key: string, fallback: TranslationKey): Promise<T> {
  const res = await fetch(`${BASE}/exam-groups${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...authHeader() },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) return examError(res, fallback);
  return (await res.json())[key] as T;
}
export const apiListGroupAssignments = (academicYearId?: string) =>
  groupApi<GroupAssignmentSummary[]>('GET', academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '', undefined, 'assignments', msg('Failed to load the group assignments'));
export const apiGetGroupAssignment = (id: string) => groupApi<GroupAssignment>('GET', `/${id}`, undefined, 'assignment', msg('Failed to load the group assignment'));
export const apiCreateGroupAssignment = (input: GroupAssignmentInput) => groupApi<GroupAssignment>('POST', '', input, 'assignment', msg('Failed to create the group assignment'));
export const apiUpdateGroupAssignment = (id: string, patch: Partial<Pick<GroupAssignmentInput, 'label' | 'kind' | 'startDate' | 'endDate'>>) =>
  groupApi<GroupAssignment>('PATCH', `/${id}`, patch, 'assignment', msg('Failed to update the group assignment'));
export const apiDeleteGroupAssignment = (id: string) => groupApi<string>('DELETE', `/${id}`, undefined, 'id', msg('Failed to delete the group assignment'));
export const apiResplitGroupAssignment = (id: string, groupCount: number) =>
  groupApi<GroupAssignment>('POST', `/${id}/resplit`, { groupCount }, 'assignment', msg('Failed to re-split the groups'));
export const apiSetGroupRoom = (id: string, groupId: string, roomId: string | null) =>
  groupApi<GroupAssignment>('PUT', `/${id}/groups/${groupId}/room`, { roomId }, 'assignment', msg('Failed to set the room'));
export const apiMoveGroupStudent = (id: string, studentId: string, groupId: string) =>
  groupApi<GroupAssignment>('PUT', `/${id}/students/${studentId}`, { groupId }, 'assignment', msg('Failed to move the student'));

// --- Complete grade sheet (feedback #511) ----------------------------------------

export interface SubjectSheetRow {
  studentId: string;
  studentName: string | null;
  /** Average of the CC marks the teacher entered. */
  cc: number | null;
  ds: number | null;
  exam: number | null;
  /** Moyenne principale: the filière formula before any retake. */
  principale: number | null;
  rattrapage: number | null;
  /** Moyenne finale: after the retake replaced the exam when better. */
  final: number | null;
}
export interface SubjectSheet {
  classId: string;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  formula: string;
  weights: { cc: number; tp: number; ds: number; exam: number };
  /** 'CC' = Contrôle Continu: CC and DS only, no exam / retake (feedback #549). 'P' = Projet: one mark at 100 %. */
  regime?: 'MX' | 'CC' | 'P' | null;
  students: SubjectSheetRow[];
  classAverage: number | null;
}
/** GET /grades/subject-sheet — one class, one subject (or every mark of the class when no subject). */
export async function apiGetSubjectSheet(classId: string, courseId?: string, academicYearId?: string): Promise<SubjectSheet> {
  const qs = new URLSearchParams({ classId });
  if (courseId) qs.set('courseId', courseId);
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const res = await fetch(`${BASE}/grades/subject-sheet?${qs}`, { headers: authHeader() });
  if (!res.ok) return gradeError(res, msg('Failed to load the grade sheet'));
  return (await res.json()).sheet as SubjectSheet;
}

/** GET /exams — exams (optionally filtered by class/course/date range/status/semester/session). */
export async function apiListExams(
  filters?: { classId?: string; courseId?: string; from?: string; to?: string; status?: string; semester?: string; session?: string },
  academicYearId?: string,
): Promise<Exam[]> {
  const qs = new URLSearchParams();
  if (filters?.classId) qs.set('classId', filters.classId);
  if (filters?.courseId) qs.set('courseId', filters.courseId);
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.semester) qs.set('semester', filters.semester);
  if (filters?.session) qs.set('session', filters.session);
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/exams${suffix}`, { headers: authHeader() });
  if (!res.ok) return examError(res, msg('Failed to load exams'));
  return (await res.json()).exams as Exam[];
}

/** POST /exams — schedule an exam. */
export async function apiCreateExam(input: ExamInput & { examType: string }): Promise<Exam> {
  const res = await fetch(`${BASE}/exams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return examError(res, msg('Failed to create exam'));
  return (await res.json()).exam as Exam;
}

export interface ExamPlanResult {
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{ index: number; ok: boolean; error?: string; examId?: string }>;
}

/** POST /exams/plan — batch-create exams (Pédagogiques "Examens/DS"), e.g. one per class for a semester. Each item runs through the same overlap check as a single create. */
export async function apiPlanExams(items: ExamInput[]): Promise<ExamPlanResult> {
  const res = await fetch(`${BASE}/exams/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) return examError(res, msg('Failed to plan exams'));
  return res.json();
}

/** PATCH /exams/:id — update an exam. */
export async function apiUpdateExam(id: string, patch: Partial<ExamInput>): Promise<Exam> {
  const res = await fetch(`${BASE}/exams/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return examError(res, msg('Failed to update exam'));
  return (await res.json()).exam as Exam;
}

/** DELETE /exams/:id — remove an exam. */
export async function apiDeleteExam(id: string): Promise<void> {
  const res = await fetch(`${BASE}/exams/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await examError(res, msg('Failed to delete exam'));
}

/** POST /exams/:id/rooms — assign a room to one exam (link and/or free-text). */
export async function apiAssignExamRoom(id: string, patch: { roomId?: string | null; room?: string | null }): Promise<Exam> {
  const res = await fetch(`${BASE}/exams/${id}/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return examError(res, msg('Failed to assign room'));
  return (await res.json()).exams?.[0] as Exam;
}

/** POST /exams/:id/invigilators — replace an exam's invigilators. */
export async function apiAssignInvigilators(id: string, invigilators: string[]): Promise<Exam> {
  const res = await fetch(`${BASE}/exams/${id}/invigilators`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ invigilators }),
  });
  if (!res.ok) return examError(res, msg('Failed to assign invigilators'));
  return (await res.json()).exam as Exam;
}

/** POST /exams/:id/absences — mark a student absent for an exam. */
export async function apiMarkExamAbsence(id: string, studentId: string, reason?: string | null): Promise<ExamAbsence> {
  const res = await fetch(`${BASE}/exams/${id}/absences`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ studentId, ...(reason !== undefined ? { reason } : {}) }),
  });
  if (!res.ok) return examError(res, msg('Failed to mark absence'));
  return (await res.json()).absence as ExamAbsence;
}

/** GET /exams/:id/absences — the exam's absence ledger. */
export async function apiGetExamAbsences(id: string): Promise<ExamAbsence[]> {
  const res = await fetch(`${BASE}/exams/${id}/absences`, { headers: authHeader() });
  if (!res.ok) return examError(res, msg('Failed to load absences'));
  return (await res.json()).absences as ExamAbsence[];
}

/** DELETE /exams/:id/absences/:studentId — remove a marked absence. */
export async function apiRemoveExamAbsence(id: string, studentId: string): Promise<void> {
  const res = await fetch(`${BASE}/exams/${id}/absences/${studentId}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await examError(res, msg('Failed to remove absence'));
}

// --- Programs (Filières) ----------------------------------------------------

export interface Program {
  id: string;
  name: string;
  code: string;
  description: string | null;
  durationYears: number;
  gradeFormula: string;
  /** Free-form CC rule ("=50%Note1 + 50%Note2"); the server has always sent it. */
  ccGradeFormula?: string | null;
  level: string | null;
  tuition: number | null;
  /** Weekly teaching load; the filière's classes inherit it (null = derive from the subjects). */
  hoursPerWeek?: number | null;
  studentCount: number;
  courseCount: number;
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProgramInput {
  name: string;
  code: string;
  description?: string | null;
  durationYears?: number;
  gradeFormula?: string;
  level?: string;
  tuition?: number;
  hoursPerWeek?: number | null;
  academicYearId?: string;
}

async function programError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /programs?search=&level= — programs (with student/course counts resolved server-side). */
export async function apiListPrograms(search?: string, academicYearId?: string, level?: string): Promise<Program[]> {
  const qs = new URLSearchParams();
  if (search) qs.set('search', search);
  if (academicYearId) qs.set('academicYearId', academicYearId);
  if (level) qs.set('level', level);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/programs${suffix}`, { headers: authHeader() });
  if (!res.ok) return programError(res, msg('Failed to load programs'));
  return (await res.json()).programs as Program[];
}

/** GET /programs/:id — one program WITH its modules nested (merged at the gateway). */
export async function apiGetProgram(id: string): Promise<{ program: Program; modules: Module[] }> {
  const res = await fetch(`${BASE}/programs/${id}`, { headers: authHeader() });
  if (!res.ok) return programError(res, msg('Failed to load program'));
  const body = (await res.json()) as { program: Program; modules: Module[] };
  return { program: body.program, modules: body.modules ?? [] };
}

/** POST /programs — create a program. */
export async function apiCreateProgram(input: ProgramInput): Promise<Program> {
  const res = await fetch(`${BASE}/programs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return programError(res, msg('Failed to create program'));
  return (await res.json()).program as Program;
}

/** PATCH /programs/:id — update a program. */
export async function apiUpdateProgram(id: string, patch: Partial<ProgramInput>): Promise<Program> {
  const res = await fetch(`${BASE}/programs/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return programError(res, msg('Failed to update program'));
  return (await res.json()).program as Program;
}

/** DELETE /programs/:id — remove a program. */
export async function apiDeleteProgram(id: string): Promise<void> {
  const res = await fetch(`${BASE}/programs/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await programError(res, msg('Failed to delete program'));
}

// --- Modules (Unités d'Enseignement) ----------------------------------------

export interface Module {
  id: string;
  programId: string;
  programName: string | null;
  name: string;
  code: string;
  /** Année d'études, 1-based (1ère année = 1). */
  studyYear: number;
  /** Semester WITHIN the study year: 1 | 2 (feedback #381 — never "S5"). */
  semester: number;
  credits: number;
  /** Teaching unit (UE) this module belongs to within its semester; null = unassigned. */
  unit: string | null;
  description: string | null;
  coefficient: number | null;
  heuresCours: number | null;
  heuresTd: number | null;
  heuresTp: number | null;
  regime: string | null;
  /** The subject's own formula; null = its filière's (feedback #543). */
  gradeFormula: string | null;
  prerequisites: string[];
  courseCount: number;
  academicYearId: string | null;
  /** Every year the module is valid for (feedback #417); empty = permanent. */
  academicYearIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ModuleInput {
  programId: string;
  name: string;
  code: string;
  studyYear?: number;
  semester: number;
  credits?: number;
  unit?: string | null;
  description?: string | null;
  coefficient?: number | null;
  heuresCours?: number | null;
  heuresTd?: number | null;
  heuresTp?: number | null;
  regime?: string | null;
  gradeFormula?: string | null;
  prerequisites?: string[] | null;
  academicYearId?: string | null;
  /** Several years; wins over academicYearId. [] or null = permanent. */
  academicYearIds?: string[] | null;
}

async function moduleError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /modules?search=&programId=&studyYear=&semester= — modules (program name + course count resolved server-side). */
export async function apiListModules(filters?: { search?: string; programId?: string; studyYear?: number; semester?: number; academicYearId?: string }): Promise<Module[]> {
  const qs = new URLSearchParams();
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.programId) qs.set('programId', filters.programId);
  if (filters?.studyYear !== undefined) qs.set('studyYear', String(filters.studyYear));
  if (filters?.semester !== undefined) qs.set('semester', String(filters.semester));
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/modules${suffix}`, { headers: authHeader() });
  if (!res.ok) return moduleError(res, msg('Failed to load modules'));
  return (await res.json()).modules as Module[];
}

/** GET /modules/program/:programId — all modules belonging to a program. */
export async function apiModulesByProgram(programId: string): Promise<Module[]> {
  const res = await fetch(`${BASE}/modules/program/${programId}`, { headers: authHeader() });
  if (!res.ok) return moduleError(res, msg('Failed to load modules'));
  return (await res.json()).modules as Module[];
}

// --- Academics study plan (semester → unit → module) -------------------------

export interface CurriculumModule {
  id: string;
  code: string;
  name: string;
  hours: number;
  credits: number;
  coefficient: number | null;
  regime: string | null;
  studyYear: number;
  semester: number;
  unit: string | null;
  academicYearId: string | null;
}

export interface CurriculumUnit {
  /** Free-text UE label; 'Uncategorized' when the modules have none. */
  name: string;
  credits: number;
  modules: CurriculumModule[];
}

export interface CurriculumSemester {
  /** Année d'études, 1-based; ordered by (studyYear, semester). */
  studyYear: number;
  /** Semester within the study year: 1 | 2. */
  semester: number;
  credits: number;
  units: CurriculumUnit[];
}

export interface Curriculum {
  program: { id: string; name: string | null; code: string | null };
  semesters: CurriculumSemester[];
}

/** GET /academics/:programId — the program's study plan grouped semester → unit → module. */
export async function apiGetCurriculum(programId: string): Promise<Curriculum> {
  const res = await fetch(`${BASE}/academics/${programId}`, { headers: authHeader() });
  if (!res.ok) return moduleError(res, msg('Failed to load curriculum'));
  return (await res.json()) as Curriculum;
}

/** GET /modules/:id — one module WITH its courses nested (merged at the gateway). */
export async function apiGetModule(id: string): Promise<{ module: Module; courses: Course[] }> {
  const res = await fetch(`${BASE}/modules/${id}`, { headers: authHeader() });
  if (!res.ok) return moduleError(res, msg('Failed to load module'));
  const body = (await res.json()) as { module: Module; courses: Course[] };
  return { module: body.module, courses: body.courses ?? [] };
}

/** POST /modules — create a module. */
export async function apiCreateModule(input: ModuleInput): Promise<Module> {
  const res = await fetch(`${BASE}/modules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return moduleError(res, msg('Failed to create module'));
  return (await res.json()).module as Module;
}

/** PATCH /modules/:id — update a module. */
export async function apiUpdateModule(id: string, patch: Partial<ModuleInput>): Promise<Module> {
  const res = await fetch(`${BASE}/modules/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return moduleError(res, msg('Failed to update module'));
  return (await res.json()).module as Module;
}

/** DELETE /modules/:id — remove a module. */
export async function apiDeleteModule(id: string): Promise<void> {
  const res = await fetch(`${BASE}/modules/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await moduleError(res, msg('Failed to delete module'));
}

// --- Roles (RBAC, Admin-only) -----------------------------------------------

/**
 * Per-role feature access. `view` = feature keys the role may see (read); `write`
 * = feature keys the role may change (mutations). `write ⊆ view`. Mirrors
 * `RolePermissions` in @eduscola/contracts (the web app doesn't import contracts).
 */
export interface RolePermissions {
  view: string[];
  write: string[];
}

/** Coerce any stored/legacy permissions value into { view, write } | null. */
export function normalizeRolePermissions(raw: unknown): RolePermissions | null {
  if (raw == null) return null;
  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];
  if (Array.isArray(raw)) {
    const list = strings(raw);
    return { view: list, write: list };
  }
  if (typeof raw === 'object') {
    const o = raw as { view?: unknown; write?: unknown };
    const write = strings(o.write);
    return { view: [...new Set([...strings(o.view), ...write])], write };
  }
  return null;
}

export interface Role {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  /** View/write feature grants; null = unrestricted (all tier features). */
  permissions: RolePermissions | null;
  userCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RoleInput {
  name?: string;
  description?: string | null;
  permissions?: RolePermissions | null;
}

/**
 * Feature catalogue an Admin can grant/revoke per role. Mirrors
 * `MANAGEABLE_FEATURES` in @eduscola/contracts (kept in sync manually; the web
 * app doesn't import the contracts package).
 */
/**
 * Portal tab feature keys — mirrors `PORTAL_TABS` / `portalTabFeature()` in
 * @eduscola/contracts. Each tab of the teacher/student/parent portals is its own
 * grantable feature, so an Admin can hide individual tabs per role.
 */
export const PORTAL_TABS = {
  teacher: ['classes', 'schedule', 'students', 'exams', 'grades', 'attendance', 'honoraires', 'internships', 'sessions'],
  student: ['classes', 'schedule', 'grades', 'attendance', 'payments', 'exams', 'internships', 'documents', 'competencies'],
  parent: ['grades', 'attendance', 'payments', 'documents'],
} as const;
export type PortalName = keyof typeof PORTAL_TABS;
export const portalTabFeature = (portal: PortalName, tab: string): string => `portal.${portal}.${tab}`;

const PORTAL_TAB_LABELS: Record<(typeof PORTAL_TABS)[PortalName][number], TranslationKey> = {
  classes: msg('Classes'), schedule: msg('Schedule'), students: msg('Students'), exams: msg('Exams'), grades: msg('Grades'),
  attendance: msg('Attendance'), honoraires: msg('Teacher pay'), internships: msg('Internships'), sessions: msg('Sessions'),
  payments: msg('Payments'), documents: msg('Documents'), competencies: msg('Competencies'),
};
const PORTAL_TABS_GROUP: Record<PortalName, TranslationKey> = {
  teacher: msg('Teacher Portal Tabs'),
  student: msg('Student Portal Tabs'),
  parent: msg('Parent Portal Tabs'),
};

/** `label` and `group` are interface text — translate them where they are rendered (`t(f.label)`). */
export const MANAGEABLE_FEATURES: { key: string; label: TranslationKey; group: TranslationKey }[] = [
  { key: 'students', label: msg('Students'), group: msg('Academics') },
  { key: 'teachers', label: msg('Teachers'), group: msg('Academics') },
  { key: 'courses', label: msg('Courses'), group: msg('Academics') },
  { key: 'classes', label: msg('Classes'), group: msg('Academics') },
  { key: 'programs', label: msg('Programs'), group: msg('Academics') },
  { key: 'modules', label: msg('Modules'), group: msg('Academics') },
  { key: 'grades', label: msg('Grades'), group: msg('Academics') },
  { key: 'exams', label: msg('Exams'), group: msg('Academics') },
  { key: 'attendance', label: msg('Attendance'), group: msg('Academics') },
  { key: 'transcripts', label: msg('Transcripts'), group: msg('Academics') },
  { key: 'admissions', label: msg('Admissions'), group: msg('People') },
  { key: 'cash', label: msg('Cash (Caisse)'), group: msg('Finance') },
  { key: 'student-payments', label: msg('Student Payments'), group: msg('Finance') },
  { key: 'teacher-payments', label: msg('Teacher Payments'), group: msg('Finance') },
  { key: 'timetabling', label: msg('Timetabling'), group: msg('Planning') },
  { key: 'teacher-portal', label: msg('Teacher Portal'), group: msg('Portals') },
  { key: 'student-portal', label: msg('Student Portal'), group: msg('Portals') },
  { key: 'parent-portal', label: msg('Parent Portal'), group: msg('Portals') },
  { key: 'ai', label: msg('AI & Analytics'), group: msg('Insights') },
  { key: 'statistics', label: msg('Statistics'), group: msg('Insights') },
  { key: 'iso', label: msg('ISO 21001'), group: msg('Insights') },
  { key: 'competency', label: msg('Competencies'), group: msg('Insights') },
  { key: 'internships', label: msg('Internships'), group: msg('People') },
  { key: 'documents', label: msg('Documents'), group: msg('People') },
  { key: 'blog', label: msg('Blog'), group: msg('Website') },
  { key: 'contact', label: msg('Contact Inbox'), group: msg('Website') },
  ...(Object.entries(PORTAL_TABS) as [PortalName, readonly (typeof PORTAL_TABS)[PortalName][number][]][]).flatMap(([portal, tabs]) =>
    tabs.map((tab) => ({
      key: portalTabFeature(portal, tab),
      label: PORTAL_TAB_LABELS[tab],
      group: PORTAL_TABS_GROUP[portal],
    })),
  ),
];

/**
 * Modules a module's screens READ from: its pickers, filters and name columns call
 * those modules' list endpoints (`GET /students`, `/teachers`, `/classes`, …), each
 * behind its own feature. A role granted `student-payments` without `students` view
 * gets 403s there and an empty student picker, so the Roles editor warns and offers
 * to add the View grants. Derived from the apiList* calls of the pages a non-staff
 * role reaches (2026-11-17); UX only, the server enforces each endpoint on its own.
 */
export const FEATURE_NEEDS: Readonly<Record<string, readonly string[]>> = {
  'student-payments': ['students', 'classes', 'programs'],
  cash: ['students'],
  'teacher-payments': ['teachers'],
  grades: ['students', 'classes', 'teachers'],
  exams: ['classes', 'teachers'],
  attendance: ['classes', 'teachers'],
  timetabling: ['classes'],
  transcripts: ['students'],
  competency: ['students', 'courses'],
  documents: ['students'],
  admissions: ['programs'],
  internships: ['students', 'teachers', 'programs'],
  courses: ['teachers', 'classes', 'modules', 'programs'],
  modules: ['programs'],
  teachers: ['courses', 'modules'],
};


/** GET /auth/my-features — the caller's role view/write grants (null = unrestricted). */
export async function apiMyFeatures(): Promise<RolePermissions | null> {
  const res = await fetch(`${BASE}/auth/my-features`, { headers: authHeader() });
  if (!res.ok) return null; // fail open on the client; the server still enforces
  return normalizeRolePermissions(((await res.json()) as { permissions: unknown }).permissions);
}

async function roleError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /roles?search= — this tenant's roles (Admin only; user counts resolved server-side). */
export async function apiListRoles(search?: string): Promise<Role[]> {
  const qs = search ? `?search=${encodeURIComponent(search)}` : '';
  const res = await fetch(`${BASE}/roles${qs}`, { headers: authHeader() });
  if (!res.ok) return roleError(res, msg('Failed to load roles'));
  const roles = (await res.json()).roles as Role[];
  return roles.map((r) => ({ ...r, permissions: normalizeRolePermissions(r.permissions) }));
}

/** POST /roles — create a role (name unique per tenant), with its feature grants if given. */
export async function apiCreateRole(input: RoleInput): Promise<Role> {
  const res = await fetch(`${BASE}/roles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return roleError(res, msg('Failed to create role'));
  return (await res.json()).role as Role;
}

/** PATCH /roles/:id — update a role's name/description. */
export async function apiUpdateRole(id: string, patch: RoleInput): Promise<Role> {
  const res = await fetch(`${BASE}/roles/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return roleError(res, msg('Failed to update role'));
  return (await res.json()).role as Role;
}

/** DELETE /roles/:id — remove a role (rejected if it's a default role or has users). */
export async function apiDeleteRole(id: string): Promise<void> {
  const res = await fetch(`${BASE}/roles/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await roleError(res, msg('Failed to delete role'));
}

/** PATCH /users/:userId/role — assign (or clear, with null) a user's role. */
export async function apiAssignUserRole(userId: string, roleId: string | null): Promise<void> {
  const res = await fetch(`${BASE}/users/${userId}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ roleId }),
  });
  if (!res.ok) await roleError(res, msg('Failed to assign role'));
}

// --- My profile (any authenticated role) -------------------------------------

export interface MyProfile {
  userId: string;
  email: string;
  fullName: string | null;
  tenantId: string;
  role: string | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  createdAt: string;
  teams: {
    configured: boolean;
    status: 'pending' | 'active' | 'failed';
    error: string | null;
    provisionedAt: string | null;
  };
}

/** GET /auth/profile — the caller's own account, fresh from the server (incl. Teams status). */
export async function apiProfile(): Promise<MyProfile> {
  const res = await fetch(`${BASE}/auth/profile`, { headers: authHeader(), credentials: 'include' });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load your profile'));
  }
  return (await res.json()) as MyProfile;
}

export interface UserAppearance {
  avatar: string | null;
  avatarThumb: string | null;
  cover: string | null;
}

async function appearanceCall(method: string, userId: string | undefined, body?: unknown): Promise<UserAppearance> {
  const path = userId ? `/users/${encodeURIComponent(userId)}/appearance` : '/users/me/appearance';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...authHeader() },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const b = (await res.json().catch(() => ({}))) as { message?: string | string[] };
    throw new Error((Array.isArray(b.message) ? b.message[0] : b.message) ?? translate('Failed to load your profile'));
  }
  return ((await res.json()).appearance ?? { avatar: null, avatarThumb: null, cover: null }) as UserAppearance;
}

/** The account photo and cover. Omit userId for the signed-in person. */
export const apiGetAppearance = (userId?: string) => appearanceCall('GET', userId);
export const apiSetAppearance = (userId: string | undefined, body: { photo?: string; thumbnail?: string; cover?: string; clearPhoto?: boolean; clearCover?: boolean }) =>
  appearanceCall('PUT', userId, body);

// --- Users (admin user management + Teams provisioning) ---------------------

export type TeamsStatus = 'pending' | 'active' | 'failed';

export interface UserAccount {
  id: string;
  email: string;
  fullName: string | null;
  role: string | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  createdAt: string;
  teamsStatus: TeamsStatus;
  teamsAadId: string | null;
  teamsError: string | null;
  teamsProvisionedAt: string | null;
  isSuspended: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
}

export interface TeamsSyncSummary {
  total: number;
  active: number;
  failed: number;
}

/** GET /users — this tenant's user accounts + whether Teams provisioning is configured (Admin only). */
export async function apiListUsers(): Promise<{ users: UserAccount[]; teamsConfigured: boolean }> {
  const res = await fetch(`${BASE}/users`, { headers: authHeader() });
  if (!res.ok) return roleError(res, msg('Failed to load users'));
  const body = (await res.json()) as { users: UserAccount[]; teamsConfigured: boolean };
  return { users: body.users ?? [], teamsConfigured: Boolean(body.teamsConfigured) };
}

/** GET /users/teams/config — whether the platform's Teams integration is configured, without loading the whole user list. */
export async function apiTeamsConfig(): Promise<boolean> {
  const res = await fetch(`${BASE}/users/teams/config`, { headers: authHeader() });
  if (!res.ok) return roleError(res, msg('Failed to load Teams configuration'));
  return Boolean(((await res.json()) as { configured: boolean }).configured);
}

/** GET /users/:userId — one account as seen from this school. Powers /dashboard/profile/:id. */
export async function apiGetUser(userId: string): Promise<UserAccount> {
  const res = await fetch(`${BASE}/users/${userId}`, { headers: authHeader() });
  if (!res.ok) return roleError(res, msg('Failed to load this user'));
  return ((await res.json()) as { user: UserAccount }).user;
}

/**
 * POST /users — create a new account in this tenant with any role (incl. Admin),
 * the deliberate admin-creates-admin path. Returns the created user and whether
 * an activation email was sent (Admins under enforced activation must verify).
 */
export interface CreateUserInput {
  email: string;
  password: string;
  roleId: string;
  fullName?: string;
}
export async function apiCreateUser(
  input: CreateUserInput,
): Promise<{ user: UserAccount | null; verificationSent: boolean }> {
  const res = await fetch(`${BASE}/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (res.status === 409) {
    const conflict = await res.clone().json().catch(() => ({}));
    if (conflict.code === 'already_member') throw new Error(translate(msg('This account is already a member of your school.')));
  }
  if (!res.ok) return roleError(res, msg('Failed to create user'));
  const body = (await res.json()) as { user: UserAccount | null; verificationSent: boolean };
  return { user: body.user ?? null, verificationSent: Boolean(body.verificationSent) };
}

/** POST /users/:userId/teams/retry — (re-)provision one user's Teams account now. */
export async function apiRetryTeamsProvisioning(userId: string): Promise<UserAccount | null> {
  const res = await fetch(`${BASE}/users/${userId}/teams/retry`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return roleError(res, msg('Failed to retry Teams provisioning'));
  return ((await res.json()) as { user: UserAccount | null }).user ?? null;
}

/** POST /users/teams/sync — bulk-provision every not-yet-active user to Teams. */
export async function apiSyncAllTeams(): Promise<TeamsSyncSummary> {
  const res = await fetch(`${BASE}/users/teams/sync`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return roleError(res, msg('Failed to sync users to Teams'));
  return ((await res.json()) as { summary: TeamsSyncSummary }).summary;
}

export interface SuspendResult {
  id: string;
  isSuspended: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
}
/** POST /users/:userId/suspend — suspend a user of THIS school (home-school-only, enforced server-side). */
export async function apiSuspendUser(userId: string, reason?: string): Promise<SuspendResult> {
  const res = await fetch(`${BASE}/users/${userId}/suspend`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ reason }),
  });
  if (!res.ok) return roleError(res, msg('Failed to suspend the user'));
  return ((await res.json()) as { user: SuspendResult }).user;
}
/** POST /users/:userId/unsuspend */
export async function apiUnsuspendUser(userId: string): Promise<SuspendResult> {
  const res = await fetch(`${BASE}/users/${userId}/unsuspend`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return roleError(res, msg('Failed to unsuspend the user'));
  return ((await res.json()) as { user: SuspendResult }).user;
}

// --- Payments (Student Payments) --------------------------------------------

export type PaymentStatus = 'unpaid' | 'paid' | 'partial' | 'overdue' | 'cancelled';
export const PAYMENT_FEE_TYPES = ['tuition', 'registration', 'examination', 'transport', 'lab', 'library', 'other'] as const;
export type PaymentFeeType = (typeof PAYMENT_FEE_TYPES)[number];
export const PAYMENT_METHODS = ['cash', 'cheque', 'bank_transfer', 'versement', 'western_union', 'mobile_money', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface Payment {
  id: string;
  studentId: string;
  studentName: string | null;
  amount: number;
  dueDate: string;
  status: PaymentStatus;
  /** 'out' = Décaissement (refund). Absent on rows from before the column existed. */
  direction?: PaymentDirection;
  /** `amount` is always the DT value; these describe a payment taken in another currency. */
  currency?: PaymentCurrency;
  originalAmount?: number | null;
  exchangeRate?: number | null;
  paymentDate: string | null;
  description: string | null;
  feeType: PaymentFeeType;
  paymentMethod: PaymentMethod;
  invoiceNumber: string | null;
  reference: string | null;
  deletedAt: string | null;
  academicYearId: string | null;
  templateFields?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export type PaymentDirection = 'in' | 'out';
export type PaymentCurrency = 'TND' | 'EUR' | 'USD';

export interface PaymentInput {
  studentId: string;
  amount: number;
  dueDate: string;
  description?: string | null;
  status?: PaymentStatus;
  feeType?: PaymentFeeType;
  paymentMethod?: PaymentMethod;
  /** Encaissement ('in', default) or Décaissement ('out', a refund). */
  direction?: PaymentDirection;
  /** Record the payment in the same step (a receipt for the full amount → status paid). */
  settle?: boolean;
  /** Foreign-currency payment: the server derives the DT `amount` from originalAmount × exchangeRate. */
  currency?: PaymentCurrency;
  originalAmount?: number;
  exchangeRate?: number;
  invoiceNumber?: string;
  reference?: string | null;
  academicYearId?: string | null;
  /** Values for the template's custom {{placeholders}} (see apiGetTemplateFields). */
  templateFields?: Record<string, string>;
}

/** One `{placeholder}` of a pdf kind's selected template, classified for form generation. */
export interface TemplateField {
  token: string;
  /** auto = the platform fills it; input = a standard form input (`input` names it); custom = free text stored in templateFields; unmapped = a free-text name (`{Nom et Prénom}`) nothing fills — it prints empty. */
  source: 'auto' | 'input' | 'custom' | 'unmapped';
  input?: string;
}
export interface TemplateFieldsResponse {
  template: { id: string; name: string; filename: string | null } | null;
  fields: TemplateField[];
}

/** GET /documents/template-fields/:kind — what the selected template of this kind needs, token by token. */
export async function apiGetTemplateFields(kind: string): Promise<TemplateFieldsResponse> {
  const res = await fetch(`${BASE}/documents/template-fields/${kind}`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load the template fields'));
  return (await res.json()) as TemplateFieldsResponse;
}

export interface PaymentSummary {
  /** Σ of the UNSETTLED part of every live charge, net of its receipts. */
  totalDue: number;
  /** Σ amount of charges whose status reached 'paid'. */
  totalPaid: number;
  /** Σ receipts recorded — money actually collected. See `Receipt`. */
  totalReceived: number;
  overdueCount: number;
}

/** A student's live balance for a year: totalDue − scholarship (floored at 0). */
export interface StudentBalance {
  studentId: string;
  academicYearId: string | null;
  totalDue: number;
  scholarship: number;
  balance: number;
}

export const SCHOLARSHIP_TYPES = ['full', 'partial', 'merit', 'need', 'external', 'other'] as const;
export type ScholarshipType = (typeof SCHOLARSHIP_TYPES)[number];

/** A scholarship row — a discount on what a student owes for a year. */
export interface Scholarship {
  id: string;
  studentId: string;
  amount: number;
  academicYearId: string | null;
  description: string | null;
  type: ScholarshipType;
  provider: string | null;
  startDate: string | null;
  endDate: string | null;
  /** 0–100 when the award is proportional; null when it is a flat `amount`. */
  percentage: number | null;
  status: ScholarshipStatus;
}

/** Mirrors SCHOLARSHIP_STATUSES in packages/contracts (apps/web never imports contracts). */
export type ScholarshipStatus = 'active' | 'inactive';

/**
 * One act of payment against a CHARGE (a `Payment` row). This is the half of
 * the money model that a `status: 'partial'` badge could not express: it records
 * how much was actually received, when, and how. A charge's status is DERIVED
 * from its receipts server-side — never set from here once one exists.
 */
export interface Receipt {
  id: string;
  paymentId: string;
  studentId: string;
  studentName: string | null;
  amount: number;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  receiptNumber: string;
  createdAt: string;
}

/** A charge with its receipts — what a row in the Paiements tab expands into. */
export interface PaymentSettlement {
  paymentId: string;
  amount: number;
  amountPaid: number;
  remaining: number;
  status: PaymentStatus;
  receipts: Receipt[];
}

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'cancelled';

export interface InvoiceItem {
  id: string;
  description: string;
  amount: number;
  /** The charge this line bills, when it bills one. */
  paymentId: string | null;
}

export interface Invoice {
  id: string;
  studentId: string;
  studentName: string | null;
  invoiceNumber: string;
  items: InvoiceItem[];
  total: number;
  issuedOn: string;
  dueDate: string | null;
  status: InvoiceStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceInput {
  studentId: string;
  items: Array<{ description: string; amount: number; paymentId?: string | null }>;
  issuedOn?: string;
  dueDate?: string | null;
  status?: InvoiceStatus;
  notes?: string | null;
}

/** A fee-template catalogue entry — assigning it stamps out payment rows. */
export interface FeeTemplate {
  id: string;
  name: string;
  feeType: PaymentFeeType;
  amount: number;
  /** Separately quoted euro price (international students); null when none. */
  amountEur?: number | null;
  /** Year of the programme this fee applies to; null = every level. */
  level?: string | null;
  programId: string | null;
  programName: string | null;
  academicYearId: string | null;
  isRequired: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface FeeTemplateInput {
  name: string;
  feeType?: PaymentFeeType;
  amount: number;
  programId?: string | null;
  academicYearId?: string | null;
  isRequired?: boolean;
}

async function paymentError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /payments?status=&studentId= — payments (studentName resolved server-side). */
export async function apiListPayments(filters?: { status?: PaymentStatus; studentId?: string; academicYearId?: string }): Promise<Payment[]> {
  const qs = new URLSearchParams();
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.studentId) qs.set('studentId', filters.studentId);
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/payments${suffix}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load payments'));
  return (await res.json()).payments as Payment[];
}

/** GET /payments/overdue — unsettled payments past their due date. */
export async function apiOverduePayments(): Promise<Payment[]> {
  const res = await fetch(`${BASE}/payments/overdue`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load overdue payments'));
  return (await res.json()).payments as Payment[];
}

/** GET /payments/summary?studentId= — totals (tenant-wide, or scoped to a student). */
export async function apiPaymentSummary(studentId?: string, academicYearId?: string): Promise<PaymentSummary> {
  const qs = new URLSearchParams();
  if (studentId) qs.set('studentId', studentId);
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/payments/summary${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load summary'));
  return (await res.json()).summary as PaymentSummary;
}

/** GET /payments/student/:studentId — a student's payment history. */
export async function apiPaymentsByStudent(studentId: string, filters?: { academicYearId?: string }): Promise<Payment[]> {
  const qs = new URLSearchParams();
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/payments/student/${studentId}${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load payments'));
  return (await res.json()).payments as Payment[];
}

/** POST /payments — record a payment. */
export async function apiCreatePayment(input: PaymentInput): Promise<Payment> {
  const res = await fetch(`${BASE}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, msg('Failed to create payment'));
  return (await res.json()).payment as Payment;
}

/** PATCH /payments/:id — update a payment. */
export async function apiUpdatePayment(id: string, patch: Partial<PaymentInput> & { paymentDate?: string | null }): Promise<Payment> {
  const res = await fetch(`${BASE}/payments/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return paymentError(res, msg('Failed to update payment'));
  return (await res.json()).payment as Payment;
}

/** POST /payments/:id/mark-paid — mark settled (status 'paid' | 'partial'; paymentDate defaults to today). */
export async function apiMarkPaymentPaid(id: string, status: 'paid' | 'partial' = 'paid', paymentDate?: string): Promise<Payment> {
  const res = await fetch(`${BASE}/payments/${id}/mark-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ status, ...(paymentDate ? { paymentDate } : {}) }),
  });
  if (!res.ok) return paymentError(res, msg('Failed to mark payment'));
  return (await res.json()).payment as Payment;
}

/** DELETE /payments/:id — remove a payment. */
export async function apiDeletePayment(id: string): Promise<void> {
  const res = await fetch(`${BASE}/payments/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await paymentError(res, msg('Failed to delete payment'));
}

/** GET /payments/balance/:studentId — what a student still owes for a year. */
export async function apiStudentBalance(studentId: string, academicYearId?: string): Promise<StudentBalance> {
  const qs = new URLSearchParams();
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/payments/balance/${studentId}${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load balance'));
  return (await res.json()).balance as StudentBalance;
}

/** GET /payments/scholarship/:studentId — one student's scholarship for a year (defaults to the active year). */
export async function apiGetScholarship(studentId: string, academicYearId?: string): Promise<Scholarship | null> {
  const qs = new URLSearchParams();
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/payments/scholarship/${studentId}${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load scholarship'));
  return (await res.json()).scholarship as Scholarship | null;
}

/** GET /payments/scholarship?studentId= — list scholarships (scoped to one student or the caller's own). */
export async function apiListScholarships(studentId?: string): Promise<Scholarship[]> {
  const qs = new URLSearchParams();
  if (studentId) qs.set('studentId', studentId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/payments/scholarship${suffix}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load scholarships'));
  return (await res.json()).scholarships as Scholarship[];
}

/** PUT /payments/scholarship — upsert a scholarship (amount 0 clears it). */
export async function apiSetScholarship(input: {
  studentId: string;
  amount: number;
  description?: string | null;
  academicYearId?: string;
  type?: ScholarshipType;
  provider?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  /** 0–100. When set it wins over `amount`, resolved against the student's real fees. */
  percentage?: number | null;
  status?: ScholarshipStatus;
}): Promise<Scholarship | null> {
  const res = await fetch(`${BASE}/payments/scholarship`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, msg('Failed to set scholarship'));
  return (await res.json()).scholarship as Scholarship | null;
}

/** DELETE /payments/scholarship/:studentId — clear a scholarship (omit academicYearId to clear every year). */
export async function apiDeleteScholarship(studentId: string, academicYearId?: string): Promise<void> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/payments/scholarship/${studentId}${qs}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await paymentError(res, msg('Failed to delete scholarship'));
}

// --- Fee templates -----------------------------------------------------------

/** GET /payments/fee-templates?programId= — the fee catalogue (Admin/Manager). */
export async function apiListFeeTemplates(programId?: string): Promise<FeeTemplate[]> {
  const qs = programId ? `?programId=${encodeURIComponent(programId)}` : '';
  const res = await fetch(`${BASE}/payments/fee-templates${qs}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load fee templates'));
  return (await res.json()).templates as FeeTemplate[];
}

/** POST /payments/fee-templates — create a fee template. */
export async function apiCreateFeeTemplate(input: FeeTemplateInput): Promise<FeeTemplate> {
  const res = await fetch(`${BASE}/payments/fee-templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, msg('Failed to create fee template'));
  return (await res.json()).template as FeeTemplate;
}

/** PATCH /payments/fee-templates/:id — update a fee template. */
export async function apiUpdateFeeTemplate(id: string, patch: Partial<FeeTemplateInput>): Promise<FeeTemplate> {
  const res = await fetch(`${BASE}/payments/fee-templates/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return paymentError(res, msg('Failed to update fee template'));
  return (await res.json()).template as FeeTemplate;
}

/** DELETE /payments/fee-templates/:id — remove a fee template. */
export async function apiDeleteFeeTemplate(id: string): Promise<void> {
  const res = await fetch(`${BASE}/payments/fee-templates/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await paymentError(res, msg('Failed to delete fee template'));
}

/** POST /payments/fee-templates/:id/assign — stamp out one payment per student. */
export async function apiAssignFeeTemplate(id: string, input: { studentIds: string[]; dueDate: string; academicYearId?: string }): Promise<{ created: number; paymentIds: string[] }> {
  const res = await fetch(`${BASE}/payments/fee-templates/${id}/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, msg('Failed to assign the fee template'));
  return res.json();
}

/** Cash report — income (collected fees) minus décaissements (paid expenses). Admin/Manager only. */
export interface PaymentReport {
  from: string | null;
  to: string | null;
  incomeTotal: number;
  expenseTotal: number;
  netTotal: number;
  byDate: Array<{ date: string; collected: number; count: number; spent: number; expenseCount: number }>;
  byFeeType: Array<{ fee_type: PaymentFeeType; collected: number; count: number }>;
  byExpenseCategory: Array<{ category: ExpenseCategory; spent: number; count: number }>;
}
export async function apiPaymentReport(filters?: { from?: string; to?: string }): Promise<PaymentReport> {
  const qs = new URLSearchParams();
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  const q = qs.toString();
  const res = await fetch(`${BASE}/payments/report${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load the cash report'));
  return (await res.json()).report as PaymentReport;
}

// --- Receipts (money actually received) -------------------------------------

/** GET /payments/receipts — the till ledger, filterable by charge/student/method/date. */
export async function apiListReceipts(filters?: {
  paymentId?: string;
  studentId?: string;
  method?: PaymentMethod;
  from?: string;
  to?: string;
}): Promise<Receipt[]> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters ?? {})) if (v) qs.set(k, String(v));
  const q = qs.toString();
  const res = await fetch(`${BASE}/payments/receipts${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load receipts'));
  return (await res.json()).receipts as Receipt[];
}

/** POST /payments/receipts — record money received. Refused server-side if it over-settles the charge. */
export async function apiCreateReceipt(input: {
  paymentId: string;
  amount: number;
  receivedOn?: string;
  method?: PaymentMethod;
  reference?: string;
  note?: string;
}): Promise<Receipt> {
  const res = await fetch(`${BASE}/payments/receipts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, msg('Failed to record the payment'));
  return (await res.json()).receipt as Receipt;
}

/** DELETE /payments/receipts/:id — reverses a mistyped receipt and re-derives the charge. */
export async function apiDeleteReceipt(id: string): Promise<void> {
  const res = await fetch(`${BASE}/payments/receipts/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to delete the receipt'));
}

/** GET /payments/:id/settlement — a charge plus every receipt against it. */
export async function apiPaymentSettlement(paymentId: string): Promise<PaymentSettlement> {
  const res = await fetch(`${BASE}/payments/${paymentId}/settlement`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load the settlement'));
  return (await res.json()).settlement as PaymentSettlement;
}

// --- Invoices ---------------------------------------------------------------

export async function apiListInvoices(filters?: { studentId?: string; status?: InvoiceStatus }): Promise<Invoice[]> {
  const qs = new URLSearchParams();
  if (filters?.studentId) qs.set('studentId', filters.studentId);
  if (filters?.status) qs.set('status', filters.status);
  const q = qs.toString();
  const res = await fetch(`${BASE}/payments/invoices${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to load invoices'));
  return (await res.json()).invoices as Invoice[];
}

export async function apiCreateInvoice(input: InvoiceInput): Promise<Invoice> {
  const res = await fetch(`${BASE}/payments/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, msg('Failed to create the invoice'));
  return (await res.json()).invoice as Invoice;
}

export async function apiUpdateInvoice(
  id: string,
  input: Partial<Pick<InvoiceInput, 'items' | 'dueDate' | 'status' | 'notes'>>,
): Promise<Invoice> {
  const res = await fetch(`${BASE}/payments/invoices/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, msg('Failed to update the invoice'));
  return (await res.json()).invoice as Invoice;
}

export async function apiDeleteInvoice(id: string): Promise<void> {
  const res = await fetch(`${BASE}/payments/invoices/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) return paymentError(res, msg('Failed to delete the invoice'));
}

// --- Cash (Caisse) ----------------------------------------------------------

/** Hand-mirrors EXPENSE_CATEGORIES in packages/contracts (apps/web never imports contracts). */
export const EXPENSE_CATEGORIES = ['salaries', 'rent', 'supplies', 'utilities', 'maintenance', 'travel', 'equipment', 'services', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_STATUSES = ['pending', 'approved', 'paid', 'rejected'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
export type TransactionType = 'credit' | 'debit';

export interface ExpenseItem {
  id: string; description: string; amount: number; category: ExpenseCategory;
  status: ExpenseStatus; paidAt: string | null; paidBy: string | null;
  notes: string | null; createdAt: string; updatedAt: string;
}
export interface ExpenseSummary {
  pending: number; approved: number; paid: number; rejected: number;
  totalPending: number; totalApproved: number; totalPaid: number;
}
export interface TransactionItem {
  id: string; type: TransactionType; amount: number; description: string;
  category: string | null; referenceType: string | null; referenceId: string | null;
  balanceAfter: number; createdAt: string;
}
export interface CashBalance { balance: number; lastUpdated: string; }
export interface PeriodSummary { credits: number; debits: number; net: number; count: number; }
export interface PlanItem {
  id: string; label: string; totalAmount: number; installmentCount: number;
  startDate: string; description: string | null; createdAt: string; updatedAt: string;
  studentId: string | null;
  enrolmentFeeId: string | null; enrolmentAmount: number | null;
  tuitionFeeId: string | null; tuitionAmount: number | null;
  scholarshipPercent: number | null;
  /** tuitionAmount after the scholarship %. */
  tuitionNetAmount: number | null;
  installments: InstallmentItem[];
}
export interface InstallmentItem {
  id: string; planId: string; amount: number; dueDate: string; paidAt: string | null;
  notes: string | null; createdAt: string; updatedAt: string;
}

async function cashError(res: Response, fallback: TranslationKey): Promise<never> {
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /cash/expenses */
export async function apiListExpenses(filters?: { category?: string; status?: string; dateFrom?: string; dateTo?: string }): Promise<ExpenseItem[]> {
  const sp = new URLSearchParams();
  if (filters) { Object.entries(filters).forEach(([k, v]) => v && sp.set(k, v)); }
  const s = sp.toString();
  const res = await fetch(`${BASE}/cash/expenses${s ? '?' + s : ''}`, { headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to load expenses'));
  return (await res.json()).expenses as ExpenseItem[];
}

/** GET /cash/expenses/summary */
export async function apiExpenseSummary(): Promise<ExpenseSummary> {
  const res = await fetch(`${BASE}/cash/expenses/summary`, { headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to load summary'));
  return (await res.json()).summary as ExpenseSummary;
}

/** POST /cash/expenses */
export async function apiCreateExpense(input: { description: string; amount: number; category?: ExpenseCategory; notes?: string }): Promise<ExpenseItem> {
  const res = await fetch(`${BASE}/cash/expenses`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return cashError(res, msg('Failed to create expense'));
  return (await res.json()).expense as ExpenseItem;
}

/** PATCH /cash/expenses/:id */
export async function apiUpdateExpense(id: string, input: Record<string, unknown>): Promise<ExpenseItem> {
  const res = await fetch(`${BASE}/cash/expenses/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return cashError(res, msg('Failed to update expense'));
  return (await res.json()).expense as ExpenseItem;
}

/** POST /cash/expenses/:id/approve */
export async function apiApproveExpense(id: string): Promise<ExpenseItem> {
  const res = await fetch(`${BASE}/cash/expenses/${id}/approve`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to approve expense'));
  return (await res.json()).expense as ExpenseItem;
}

/** POST /cash/expenses/:id/pay */
export async function apiPayExpense(id: string, paidBy?: string): Promise<ExpenseItem> {
  const res = await fetch(`${BASE}/cash/expenses/${id}/pay`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ paidBy: paidBy ?? '' }),
  });
  if (!res.ok) return cashError(res, msg('Failed to pay expense'));
  return (await res.json()).expense as ExpenseItem;
}

/** POST /cash/expenses/:id/reject */
export async function apiRejectExpense(id: string): Promise<ExpenseItem> {
  const res = await fetch(`${BASE}/cash/expenses/${id}/reject`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to reject expense'));
  return (await res.json()).expense as ExpenseItem;
}

/** DELETE /cash/expenses/:id */
export async function apiDeleteExpense(id: string): Promise<void> {
  const res = await fetch(`${BASE}/cash/expenses/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await cashError(res, msg('Failed to delete expense'));
}

/** GET /cash/transactions */
export async function apiListTransactions(filters?: { dateFrom?: string; dateTo?: string; type?: string; category?: string }): Promise<TransactionItem[]> {
  const sp = new URLSearchParams();
  if (filters) { Object.entries(filters).forEach(([k, v]) => v && sp.set(k, v)); }
  const s = sp.toString();
  const res = await fetch(`${BASE}/cash/transactions${s ? '?' + s : ''}`, { headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to load transactions'));
  return (await res.json()).transactions as TransactionItem[];
}

/** GET /cash/transactions/balance */
export async function apiCashBalance(): Promise<CashBalance> {
  const res = await fetch(`${BASE}/cash/transactions/balance`, { headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to load balance'));
  return (await res.json()) as CashBalance;
}

/** GET /cash/transactions/summary?period= */
export async function apiPeriodSummary(period: 'day' | 'week' | 'month'): Promise<PeriodSummary> {
  const res = await fetch(`${BASE}/cash/transactions/summary?period=${period}`, { headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to load summary'));
  return (await res.json()).summary as PeriodSummary;
}

/** POST /cash/transactions */
export async function apiCreateTransaction(input: { type: TransactionType; amount: number; description: string; category?: string }): Promise<TransactionItem> {
  const res = await fetch(`${BASE}/cash/transactions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return cashError(res, msg('Failed to create transaction'));
  return (await res.json()).transaction as TransactionItem;
}

/** GET /cash/plans */
export async function apiListPlans(): Promise<PlanItem[]> {
  const res = await fetch(`${BASE}/cash/plans`, { headers: authHeader() });
  if (!res.ok) return cashError(res, msg('Failed to load plans'));
  return (await res.json()).plans as PlanItem[];
}

/** POST /cash/plans */
export async function apiCreatePlan(input: {
  label: string; totalAmount?: number; installmentCount: number; startDate: string; description?: string;
  studentId?: string; enrolmentFeeId?: string; enrolmentAmount?: number;
  tuitionFeeId?: string; tuitionAmount?: number; scholarshipPercent?: number;
}): Promise<PlanItem> {
  const res = await fetch(`${BASE}/cash/plans`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return cashError(res, msg('Failed to create plan'));
  return (await res.json()).plan as PlanItem;
}

/** DELETE /cash/plans/:id */
export async function apiDeletePlan(id: string): Promise<void> {
  const res = await fetch(`${BASE}/cash/plans/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await cashError(res, msg('Failed to delete plan'));
}

/** POST /cash/installments/:id/mark-paid */
export async function apiMarkInstallmentPaid(id: string, notes?: string): Promise<InstallmentItem> {
  const res = await fetch(`${BASE}/cash/installments/${id}/mark-paid`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ notes: notes ?? '' }),
  });
  if (!res.ok) return cashError(res, msg('Failed to mark installment paid'));
  return (await res.json()).installment as InstallmentItem;
}

// --- Teacher Payments -------------------------------------------------------

export type TeacherPaymentStatus = 'unpaid' | 'paid';

export interface TeacherRate {
  id: string;
  teacherId: string;
  teacherName: string | null;
  ratePerHour: number;
  effectiveDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherPayment {
  id: string;
  teacherId: string;
  teacherName: string | null;
  amount: number;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  description: string | null;
  status: TeacherPaymentStatus;
  paymentMethod: PaymentMethod;
  invoiceNumber: string | null;
  ratePerHour: number | null;
  /** Withheld from `amount`, which is the GROSS figure. 0 on legacy rows. */
  deductions: number;
  /** `amount - deductions`, derived server-side on read so it cannot drift. */
  netAmount: number;
  paymentDate: string | null;
  deletedAt: string | null;
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherPaymentInput {
  teacherId: string;
  amount: number;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  description?: string | null;
  status?: TeacherPaymentStatus;
  paymentMethod?: PaymentMethod;
  invoiceNumber?: string;
  ratePerHour?: number | null;
  deductions?: number;
  academicYearId?: string | null;
}

export interface PaymentCalculation {
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  ratePerHour: number;
  amount: number;
}

export interface TeacherPaymentSummary {
  totalUnpaid: number;
  totalPaid: number;
  pendingCount: number;
}

async function tpError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

// Rates
/** PUT /teacher-payments/rates — set (upsert) a teacher's hourly rate. */
export async function apiSetTeacherRate(input: { teacherId: string; ratePerHour: number; effectiveDate: string }): Promise<TeacherRate> {
  const res = await fetch(`${BASE}/teacher-payments/rates`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return tpError(res, msg('Failed to set rate'));
  return (await res.json()).rate as TeacherRate;
}

/** GET /teacher-payments/rates/:teacherId/current — the rate in effect (or null). */
export async function apiTeacherCurrentRate(teacherId: string): Promise<TeacherRate | null> {
  const res = await fetch(`${BASE}/teacher-payments/rates/${teacherId}/current`, { headers: authHeader() });
  if (!res.ok) return tpError(res, msg('Failed to load rate'));
  return (await res.json()).rate as TeacherRate | null;
}

/** GET /teacher-payments/rates/:teacherId/history — a teacher's rate history. */
export async function apiTeacherRateHistory(teacherId: string): Promise<TeacherRate[]> {
  const res = await fetch(`${BASE}/teacher-payments/rates/${teacherId}/history`, { headers: authHeader() });
  if (!res.ok) return tpError(res, msg('Failed to load rate history'));
  return (await res.json()).rates as TeacherRate[];
}

// Calculation
/** POST /teacher-payments/calculate — hours (from Classes) × current rate for a period. */
export async function apiCalculateTeacherPayment(input: { teacherId: string; periodStart: string; periodEnd: string }): Promise<PaymentCalculation> {
  const res = await fetch(`${BASE}/teacher-payments/calculate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return tpError(res, msg('Failed to calculate'));
  return (await res.json()).calculation as PaymentCalculation;
}

// Payments
/** GET /teacher-payments?status=&teacherId= — teacher payments (teacherName resolved). */
export async function apiListTeacherPayments(filters?: { status?: TeacherPaymentStatus; teacherId?: string; academicYearId?: string }): Promise<TeacherPayment[]> {
  const qs = new URLSearchParams();
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.teacherId) qs.set('teacherId', filters.teacherId);
  if (filters?.academicYearId) qs.set('academicYearId', filters.academicYearId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/teacher-payments${suffix}`, { headers: authHeader() });
  if (!res.ok) return tpError(res, msg('Failed to load teacher payments'));
  return (await res.json()).payments as TeacherPayment[];
}

/** GET /teacher-payments/pending — unpaid teacher payments. */
export async function apiPendingTeacherPayments(): Promise<TeacherPayment[]> {
  const res = await fetch(`${BASE}/teacher-payments/pending`, { headers: authHeader() });
  if (!res.ok) return tpError(res, msg('Failed to load pending payments'));
  return (await res.json()).payments as TeacherPayment[];
}

/** GET /teacher-payments/summary?teacherId= — totals (tenant-wide or per teacher). */
export async function apiTeacherPaymentSummary(teacherId?: string, academicYearId?: string): Promise<TeacherPaymentSummary> {
  const qs = new URLSearchParams();
  if (teacherId) qs.set('teacherId', teacherId);
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const q = qs.toString();
  const res = await fetch(`${BASE}/teacher-payments/summary${q ? `?${q}` : ''}`, { headers: authHeader() });
  if (!res.ok) return tpError(res, msg('Failed to load summary'));
  return (await res.json()).summary as TeacherPaymentSummary;
}

/** POST /teacher-payments — record a teacher payment. */
export async function apiCreateTeacherPayment(input: TeacherPaymentInput): Promise<TeacherPayment> {
  const res = await fetch(`${BASE}/teacher-payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return tpError(res, msg('Failed to create payment'));
  return (await res.json()).payment as TeacherPayment;
}

/** PATCH /teacher-payments/:id — update a teacher payment. */
export async function apiUpdateTeacherPayment(id: string, patch: Partial<TeacherPaymentInput> & { paymentDate?: string | null }): Promise<TeacherPayment> {
  const res = await fetch(`${BASE}/teacher-payments/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return tpError(res, msg('Failed to update payment'));
  return (await res.json()).payment as TeacherPayment;
}

/** POST /teacher-payments/:id/mark-paid — mark settled (paymentDate defaults to today). */
export async function apiMarkTeacherPaymentPaid(id: string, paymentDate?: string): Promise<TeacherPayment> {
  const res = await fetch(`${BASE}/teacher-payments/${id}/mark-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(paymentDate ? { paymentDate } : {}),
  });
  if (!res.ok) return tpError(res, msg('Failed to mark payment'));
  return (await res.json()).payment as TeacherPayment;
}

/** DELETE /teacher-payments/:id — remove a teacher payment. */
export async function apiDeleteTeacherPayment(id: string): Promise<void> {
  const res = await fetch(`${BASE}/teacher-payments/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await tpError(res, msg('Failed to delete payment'));
}

// Fee configurations — reusable named pay-rate templates.
export type FeeCalculationType = 'hourly' | 'monthly' | 'fixed';
export const FEE_CALCULATION_TYPES: FeeCalculationType[] = ['hourly', 'monthly', 'fixed'];

export interface TeacherFeeConfiguration {
  id: string;
  name: string;
  description: string | null;
  calculationType: FeeCalculationType;
  qualification: string | null;
  teacherType: string | null;
  hourlyRate: number | null;
  monthlySalary: number | null;
  fixedAmount: number | null;
  academicYearId: string | null;
  isActive: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherFeeConfigurationInput {
  name: string;
  description?: string | null;
  calculationType: FeeCalculationType;
  qualification?: string | null;
  teacherType?: string | null;
  hourlyRate?: number | null;
  monthlySalary?: number | null;
  fixedAmount?: number | null;
  isActive?: boolean;
}

/** GET /teacher-payments/fee-configurations — the pay-rate template catalogue. */
export async function apiListFeeConfigurations(): Promise<TeacherFeeConfiguration[]> {
  const res = await fetch(`${BASE}/teacher-payments/fee-configurations`, { headers: authHeader() });
  if (!res.ok) return tpError(res, msg('Failed to load fee configurations'));
  return (await res.json()).feeConfigurations as TeacherFeeConfiguration[];
}

/** POST /teacher-payments/fee-configurations — create a fee configuration template. */
export async function apiCreateFeeConfiguration(input: TeacherFeeConfigurationInput): Promise<TeacherFeeConfiguration> {
  const res = await fetch(`${BASE}/teacher-payments/fee-configurations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return tpError(res, msg('Failed to create fee configuration'));
  return (await res.json()).feeConfiguration as TeacherFeeConfiguration;
}

/** PATCH /teacher-payments/fee-configurations/:id — update a fee configuration template. */
export async function apiUpdateFeeConfiguration(id: string, patch: Partial<TeacherFeeConfigurationInput>): Promise<TeacherFeeConfiguration> {
  const res = await fetch(`${BASE}/teacher-payments/fee-configurations/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return tpError(res, msg('Failed to update fee configuration'));
  return (await res.json()).feeConfiguration as TeacherFeeConfiguration;
}

/** DELETE /teacher-payments/fee-configurations/:id — remove a fee configuration template. */
export async function apiDeleteFeeConfiguration(id: string): Promise<void> {
  const res = await fetch(`${BASE}/teacher-payments/fee-configurations/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await tpError(res, msg('Failed to delete fee configuration'));
}

// --- Admissions -------------------------------------------------------------

export type ApplicantStatus = 'submitted' | 'under_review' | 'accepted' | 'rejected';
export type DocumentStatus = 'pending' | 'verified' | 'rejected';

export interface ApplicantDocument {
  name: string;
  url: string;
  status: DocumentStatus;
}

export interface Applicant {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  programId: string;
  programName: string | null;
  studentId: string | null;
  preferredStartDate: string | null;
  status: ApplicantStatus;
  documents: ApplicantDocument[];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicantStats {
  total: number;
  byStatus: { submitted: number; underReview: number; accepted: number; rejected: number };
  byProgram: Array<{ programId: string; programName: string | null; count: number }>;
}

/** Public application input (no auth). `tenantId` is the target institution code. */
export interface PublicApplicantInput {
  tenantId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  programId: string;
  preferredStartDate?: string;
  documents?: Array<{ name: string; url: string }>;
  notes?: string;
}

async function admissionsError(res: Response, fallback: TranslationKey, publicRoute = false): Promise<never> {
  if (!publicRoute) handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** POST /applicants/public — submit an application. PUBLIC (no auth). */
export async function apiSubmitApplication(input: PublicApplicantInput): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) return admissionsError(res, msg('Failed to submit application'), true);
  return (await res.json()).applicant as Applicant;
}

/** GET /applicants — admin list with filters. Returns { applicants, total }. */
export async function apiListApplicants(filters?: { search?: string; programId?: string; status?: ApplicantStatus; limit?: number; offset?: number }): Promise<{ applicants: Applicant[]; total: number }> {
  const qs = new URLSearchParams();
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.programId) qs.set('programId', filters.programId);
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.limit !== undefined) qs.set('limit', String(filters.limit));
  if (filters?.offset !== undefined) qs.set('offset', String(filters.offset));
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/applicants${suffix}`, { headers: authHeader() });
  if (!res.ok) return admissionsError(res, msg('Failed to load applicants'));
  const data = await res.json();
  return { applicants: data.applicants as Applicant[], total: data.total as number };
}

/** GET /applicants/stats — admissions dashboard roll-up. */
export async function apiApplicantStats(): Promise<ApplicantStats> {
  const res = await fetch(`${BASE}/applicants/stats`, { headers: authHeader() });
  if (!res.ok) return admissionsError(res, msg('Failed to load stats'));
  return (await res.json()).stats as ApplicantStats;
}

/** GET /applicants/:id — one applicant. */
export async function apiGetApplicant(id: string): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/${id}`, { headers: authHeader() });
  if (!res.ok) return admissionsError(res, msg('Failed to load applicant'));
  return (await res.json()).applicant as Applicant;
}

/** PATCH /applicants/:id — update (incl. status change). */
export async function apiUpdateApplicant(id: string, patch: Partial<{ status: ApplicantStatus; notes: string | null; phone: string | null; programId: string; preferredStartDate: string | null }>): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return admissionsError(res, msg('Failed to update applicant'));
  return (await res.json()).applicant as Applicant;
}

/** DELETE /applicants/:id — remove an applicant. */
export async function apiDeleteApplicant(id: string): Promise<void> {
  const res = await fetch(`${BASE}/applicants/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await admissionsError(res, msg('Failed to delete applicant'));
}

/** POST /applicants/:id/verify-document — set a document's verification status. */
export async function apiVerifyDocument(id: string, documentName: string, status: DocumentStatus): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/${id}/verify-document`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ documentName, status }),
  });
  if (!res.ok) return admissionsError(res, msg('Failed to verify document'));
  return (await res.json()).applicant as Applicant;
}

/** POST /applicants/:id/convert — convert an accepted applicant into a Student. */
export async function apiConvertApplicant(id: string): Promise<{ student: { id: string; name: string }; alreadyStudent?: boolean; applicant: Applicant }> {
  const res = await fetch(`${BASE}/applicants/${id}/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({}),
  });
  if (!res.ok) return admissionsError(res, msg('Failed to convert applicant'));
  return res.json();
}

// --- Scheduling: Rooms ------------------------------------------------------

export interface Room {
  id: string;
  name: string;
  code: string;
  capacity: number;
  equipment: string[];
  description: string | null;
  type: 'amphi' | 'salle' | 'tp_lab' | 'td_room' | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RoomInput {
  name: string;
  /** No longer asked for (feedback #483): generated from the name on create, kept on edit. */
  code?: string;
  capacity: number;
  equipment?: string[];
  description?: string | null;
  type?: 'amphi' | 'salle' | 'tp_lab' | 'td_room' | null;
  isActive?: boolean;
}

async function schedulingError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

// --- Scheduling: Academic years ---------------------------------------------

export interface AcademicYear {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AcademicYearInput {
  name: string;
  startDate: string;
  endDate: string;
  isActive?: boolean;
}

/** GET /academic-years — this tenant's academic years. */
export async function apiListAcademicYears(): Promise<AcademicYear[]> {
  const res = await fetch(`${BASE}/academic-years`, { headers: authHeaderAnyYear() });
  if (!res.ok) return schedulingError(res, msg('Failed to load academic years'));
  return (await res.json()).years as AcademicYear[];
}

/** GET /academic-years/active — the active year (or null). */
export async function apiActiveAcademicYear(): Promise<AcademicYear | null> {
  const res = await fetch(`${BASE}/academic-years/active`, { headers: authHeaderAnyYear() });
  if (!res.ok) return schedulingError(res, msg('Failed to load active year'));
  return (await res.json()).year as AcademicYear | null;
}

/** POST /academic-years — create a year (setting active deactivates the others). */
export async function apiCreateAcademicYear(input: AcademicYearInput): Promise<AcademicYear> {
  const res = await fetch(`${BASE}/academic-years`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to create academic year'));
  return (await res.json()).year as AcademicYear;
}

/** PATCH /academic-years/:id — update a year (setting active deactivates the others). */
export async function apiUpdateAcademicYear(id: string, patch: Partial<AcademicYearInput>): Promise<AcademicYear> {
  const res = await fetch(`${BASE}/academic-years/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to update academic year'));
  return (await res.json()).year as AcademicYear;
}

/** DELETE /academic-years/:id — remove a year. */
export async function apiDeleteAcademicYear(id: string): Promise<void> {
  const res = await fetch(`${BASE}/academic-years/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await schedulingError(res, msg('Failed to delete academic year'));
}

/** GET /rooms — this tenant's rooms. */
export async function apiListRooms(filters?: { search?: string; minCapacity?: number }): Promise<Room[]> {
  const qs = new URLSearchParams();
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.minCapacity !== undefined) qs.set('minCapacity', String(filters.minCapacity));
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/rooms${suffix}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, msg('Failed to load rooms'));
  return (await res.json()).rooms as Room[];
}

/** POST /rooms — create a room (code unique per tenant). */
export async function apiCreateRoom(input: RoomInput): Promise<Room> {
  const res = await fetch(`${BASE}/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to create room'));
  return (await res.json()).room as Room;
}

/** PATCH /rooms/:id — update a room. */
export async function apiUpdateRoom(id: string, patch: Partial<RoomInput>): Promise<Room> {
  const res = await fetch(`${BASE}/rooms/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to update room'));
  return (await res.json()).room as Room;
}

/** DELETE /rooms/:id — remove a room. */
export async function apiDeleteRoom(id: string): Promise<void> {
  const res = await fetch(`${BASE}/rooms/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await schedulingError(res, msg('Failed to delete room'));
}

// --- Scheduling: Calendar events --------------------------------------------

export type CalendarEventType = 'holiday' | 'exam' | 'break' | 'event';

export interface CalendarEvent {
  id: string;
  title: string;
  /** First day (the only day for a single-day event). */
  date: string;
  /** Last day of a period, inclusive; null for a single day. */
  endDate?: string | null;
  type: CalendarEventType;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  color: string | null;
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventInput {
  title: string;
  date: string;
  /** Last day of a period (DS/exam weeks, a break, a multi-day holiday), inclusive. */
  endDate?: string | null;
  type: CalendarEventType;
  description?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  color?: string | null;
  academicYearId?: string;
}

/** GET /calendar/events — events (optionally filtered by date range + type + academic year). */
export async function apiListCalendarEvents(filters?: { from?: string; to?: string; type?: CalendarEventType }, academicYearId?: string): Promise<CalendarEvent[]> {
  const qs = new URLSearchParams();
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  if (filters?.type) qs.set('type', filters.type);
  if (academicYearId) qs.set('academicYearId', academicYearId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/calendar/events${suffix}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, msg('Failed to load calendar'));
  return (await res.json()).events as CalendarEvent[];
}

/** POST /calendar/events — create a calendar event. */
export async function apiCreateCalendarEvent(input: CalendarEventInput): Promise<CalendarEvent> {
  const res = await fetch(`${BASE}/calendar/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to create event'));
  return (await res.json()).event as CalendarEvent;
}

/** PATCH /calendar/events/:id — update a calendar event. */
export async function apiUpdateCalendarEvent(id: string, patch: Partial<CalendarEventInput>): Promise<CalendarEvent> {
  const res = await fetch(`${BASE}/calendar/events/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to update event'));
  return (await res.json()).event as CalendarEvent;
}

/** DELETE /calendar/events/:id — remove a calendar event. */
export async function apiDeleteCalendarEvent(id: string): Promise<void> {
  const res = await fetch(`${BASE}/calendar/events/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await schedulingError(res, msg('Failed to delete event'));
}

// --- Scheduling: Timetable --------------------------------------------------

export interface TimetableSlot {
  id: string;
  classId: string;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  teacherId: string | null;
  teacherName: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  roomId: string | null;
  roomName: string | null;
  term: string | null;
  weekParity: 'all' | 'even' | 'odd';
  scheduleType: 'regular' | 'exam' | 'catch-up';
  specificDate: string | null;
  validFrom: string | null;
  validTo: string | null;
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimetableSlotInput {
  classId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity?: 'all' | 'even' | 'odd';
  roomId?: string | null;
  term?: string | null;
  academicYearId?: string;
  // Nullable like roomId: the slot form clears an override by sending null on
  // UPDATE. CREATE's schema is optional-not-nullable, so the caller maps null
  // to undefined there — same dance apiCreateSlot already does for roomId/term.
  courseId?: string | null;
  teacherId?: string | null;
  specificDate?: string;
  scheduleType?: 'regular' | 'exam' | 'catch-up';
  validFrom?: string;
  validTo?: string;
}

export interface TimetableGrid {
  slots: TimetableSlot[];
  days: string[];
}

export interface ConflictCheck {
  hasConflict: boolean;
  conflicts: TimetableSlot[];
}

export interface TimetableGenerationOptions {
  academicYearId?: string;
  term?: string;
  assignRooms?: boolean;
  replaceExisting?: boolean;
  sessionMinutes?: number;
  days?: number[];
  startHour?: number;
  endHour?: number;
}

export interface TimetableGenerationResult {
  created: number;
  classes: number;
  skipped: Array<{ classId: string; className: string | null; reason: string }>;
  conflicts: TimetableSlot[];
}

export interface RoomAvailability {
  roomId: string;
  available: boolean;
  conflicts: TimetableSlot[];
}

/** GET /timetable — all slots for this tenant (+ day labels). */
export async function apiListTimetable(filters?: {
  academicYearId?: string;
  classId?: string;
  teacherId?: string;
  roomId?: string;
  courseId?: string;
  dayOfWeek?: number;
  scheduleType?: string;
  term?: string;
  from?: string;
  to?: string;
}): Promise<TimetableGrid> {
  const qs = new URLSearchParams();
  if (filters) {
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
  }
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/timetable${suffix}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, msg('Failed to load timetable'));
  return (await res.json()) as TimetableGrid;
}

/** GET /timetable/class|teacher|room/:id — a filtered timetable. */
export async function apiTimetableBy(kind: 'class' | 'teacher' | 'room', id: string, term?: string): Promise<TimetableGrid> {
  const qs = term ? `?term=${encodeURIComponent(term)}` : '';
  const res = await fetch(`${BASE}/timetable/${kind}/${id}${qs}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, msg('Failed to load timetable'));
  return (await res.json()) as TimetableGrid;
}

/** POST /timetable/check-conflicts — advisory conflict check before saving. */
export async function apiCheckConflicts(input: {
  classId?: string;
  teacherId?: string;
  roomId?: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity?: 'all' | 'even' | 'odd';
  specificDate?: string;
  excludeSlotId?: string;
}): Promise<ConflictCheck> {
  const res = await fetch(`${BASE}/timetable/check-conflicts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to check conflicts'));
  return (await res.json()) as ConflictCheck;
}

/** POST /timetable/generate — automatic timetable generation (Admin/Manager). */
export async function apiGenerateTimetable(options: TimetableGenerationOptions): Promise<TimetableGenerationResult> {
  const res = await fetch(`${BASE}/timetable/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(options),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to generate timetable'));
  return (await res.json()) as TimetableGenerationResult;
}

/** GET /rooms/:id/availability — is the room free at a proposed time? */
export async function apiGetRoomAvailability(
  roomId: string,
  input: { dayOfWeek: number; startTime: string; endTime: string; weekParity?: 'all' | 'even' | 'odd'; specificDate?: string; excludeSlotId?: string },
): Promise<RoomAvailability> {
  const qs = new URLSearchParams({
    dayOfWeek: String(input.dayOfWeek),
    startTime: input.startTime,
    endTime: input.endTime,
  });
  if (input.weekParity) qs.set('weekParity', input.weekParity);
  if (input.specificDate) qs.set('specificDate', input.specificDate);
  if (input.excludeSlotId) qs.set('excludeSlotId', input.excludeSlotId);
  const res = await fetch(`${BASE}/rooms/${roomId}/availability?${qs}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, msg('Failed to check room availability'));
  return (await res.json()) as RoomAvailability;
}

/** GET /timetable/export/:scope/:id — download the weekly timetable as a file. */
export async function apiExportTimetable(kind: 'class' | 'teacher' | 'room', id: string, format: 'ical' | 'csv' | 'pdf' | 'xlsx'): Promise<void> {
  const suffix = format === 'pdf' ? '/pdf' : `?format=${format}`;
  const res = await fetch(`${BASE}/timetable/export/${kind}/${id}${suffix}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, msg('Failed to export timetable'));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `timetable-${kind}-${id}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** POST /timetable — create a slot (409 on class/teacher/room conflict). */
export async function apiCreateSlot(input: TimetableSlotInput): Promise<TimetableSlot> {
  const res = await fetch(`${BASE}/timetable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to create slot'));
  return (await res.json()).slot as TimetableSlot;
}

/** PATCH /timetable/:id — update a slot (conflict-checked, excludes self). */
export async function apiUpdateSlot(id: string, patch: Partial<TimetableSlotInput>): Promise<TimetableSlot> {
  const res = await fetch(`${BASE}/timetable/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return schedulingError(res, msg('Failed to update slot'));
  return (await res.json()).slot as TimetableSlot;
}

/** DELETE /timetable/:id — remove a slot. */
export async function apiDeleteSlot(id: string): Promise<void> {
  const res = await fetch(`${BASE}/timetable/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await schedulingError(res, msg('Failed to delete slot'));
}

// --- Subscription -----------------------------------------------------------

export type SubscriptionTier = 'starter' | 'professional' | 'enterprise';

export interface Subscription {
  tier: SubscriptionTier;
  features: string[];
  pluginFeatures?: string[];
  enabledPluginFeatures?: string[];
  enabledPlugins?: string[];
  limits: { maxStudents: number | null; maxTeachers: number | null; maxClasses: number | null };
  expiresAt: string | null;
  billing?: {
    configured: boolean;
    prices: Record<SubscriptionTier, { month: boolean; year: boolean }>;
    status: string | null;
    interval: 'month' | 'year' | null;
    cancelAtPeriodEnd: boolean;
    linked: boolean;
    publishableKey: string | null;
    access?: 'legacy' | 'full' | 'grace' | 'restricted';
  };
}

export interface SubscriptionUsage {
  studentCount: number;
  teacherCount: number;
  classCount: number;
  maxStudents: number | null;
  maxTeachers: number | null;
  maxClasses: number | null;
  withinLimits: boolean;
}

/** GET /subscription — this tenant's tier, unlocked features, and limits. */
export async function apiGetSubscription(): Promise<Subscription> {
  const res = await fetch(`${BASE}/subscription`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load subscription'));
  }
  return (await res.json()) as Subscription;
}

/** POST /subscription/checkout — Stripe-hosted payment for one configured price. */
export async function apiStartStripeCheckout(
  tier: SubscriptionTier,
  interval: 'month' | 'year',
): Promise<{ url: string }> {
  const res = await fetch(`${BASE}/subscription/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ tier, interval }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Stripe could not start checkout'));
  }
  return (await res.json()) as { url: string };
}

/** POST /subscription/portal — Stripe's page for invoices and cancellation. */
export async function apiOpenStripePortal(): Promise<{ url: string }> {
  const res = await fetch(`${BASE}/subscription/portal`, {
    method: 'POST',
    headers: authHeader(),
    body: '{}',
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Stripe could not open billing'));
  }
  return (await res.json()) as { url: string };
}

/** GET /subscription/limits — current usage vs. limits (for progress bars). */
export async function apiSubscriptionUsage(): Promise<SubscriptionUsage> {
  const res = await fetch(`${BASE}/subscription/limits`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load usage'));
  }
  return (await res.json()) as SubscriptionUsage;
}

/**
 * PUT /subscription — set the tier directly.
 *
 * Refused (403) unless the deployment sets SELF_SERVICE_TIER_CHANGE: a school
 * cannot grant itself a paid plan. The supported route is a request the
 * platform team reviews — see apiRequestSubscriptionChange below.
 */
export async function apiUpdateSubscription(tier: SubscriptionTier): Promise<Subscription> {
  const res = await fetch(`${BASE}/subscription`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ tier }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to update subscription'));
  }
  return (await res.json()) as Subscription;
}

// --- Plan change requests ---------------------------------------------------
// Creating an organisation is self-service; changing what it pays for is a
// commercial decision, so a school ASKS and the platform team answers.

export type SubscriptionRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface SubscriptionRequest {
  id: string;
  tenantId: string;
  /** The tier the school held WHEN IT ASKED — not necessarily the current one. */
  currentTier: SubscriptionTier;
  requestedTier: SubscriptionTier;
  status: SubscriptionRequestStatus;
  message: string | null;
  requestedByEmail: string | null;
  requestedAt: string;
  reviewedAt: string | null;
  /** The platform team's answer, shown on both an approval and a rejection. */
  reviewNote: string | null;
}

/** GET /subscription/requests — this school's own request history (Admin only). */
export async function apiListSubscriptionRequests(): Promise<SubscriptionRequest[]> {
  const res = await fetch(`${BASE}/subscription/requests`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load plan requests'));
  }
  return ((await res.json()) as { requests: SubscriptionRequest[] }).requests ?? [];
}

/** POST /subscription/requests — ask the platform team for a different plan. */
export async function apiRequestSubscriptionChange(
  requestedTier: SubscriptionTier,
  message?: string,
): Promise<SubscriptionRequest> {
  const res = await fetch(`${BASE}/subscription/requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ requestedTier, ...(message ? { message } : {}) }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to submit the request'));
  }
  return ((await res.json()) as { request: SubscriptionRequest }).request;
}

/** DELETE /subscription/requests/:id — withdraw a request nobody has reviewed yet. */
export async function apiCancelSubscriptionRequest(id: string): Promise<SubscriptionRequest> {
  const res = await fetch(`${BASE}/subscription/requests/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to withdraw the request'));
  }
  return ((await res.json()) as { request: SubscriptionRequest }).request;
}

// --- Parents (admin) --------------------------------------------------------

export interface Parent {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  studentCount: number;
  createdAt: string;
  updatedAt: string;
}
export interface ParentChild {
  id: string;
  name: string | null;
  email: string | null;
}

async function parentError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiListParents(): Promise<Parent[]> {
  const res = await fetch(`${BASE}/parents`, { headers: authHeader() });
  if (!res.ok) return parentError(res, msg('Failed to load parents'));
  return (await res.json()).parents as Parent[];
}
/** GET /parents/:id — one parent, for the detail page. */
export async function apiGetParent(id: string): Promise<Parent> {
  const res = await fetch(`${BASE}/parents/${id}`, { headers: authHeader() });
  if (!res.ok) return parentError(res, msg('Failed to load parent'));
  return (await res.json()).parent as Parent;
}
export async function apiCreateParent(input: { name: string; email: string; phone?: string; studentIds: string[] }): Promise<Parent> {
  const res = await fetch(`${BASE}/parents`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return parentError(res, msg('Failed to create parent'));
  return (await res.json()).parent as Parent;
}
export async function apiUpdateParent(id: string, patch: { name?: string; email?: string; phone?: string | null }): Promise<Parent> {
  const res = await fetch(`${BASE}/parents/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(patch) });
  if (!res.ok) return parentError(res, msg('Failed to update parent'));
  return (await res.json()).parent as Parent;
}
export async function apiDeleteParent(id: string): Promise<void> {
  const res = await fetch(`${BASE}/parents/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await parentError(res, msg('Failed to delete parent'));
}
export async function apiParentChildren(id: string): Promise<ParentChild[]> {
  const res = await fetch(`${BASE}/parents/${id}/students`, { headers: authHeader() });
  if (!res.ok) return parentError(res, msg('Failed to load children'));
  return (await res.json()).children as ParentChild[];
}
export async function apiLinkParentStudent(id: string, studentId: string): Promise<void> {
  const res = await fetch(`${BASE}/parents/${id}/students`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ studentId }) });
  if (!res.ok) await parentError(res, msg('Failed to link student'));
}
export async function apiUnlinkParentStudent(id: string, studentId: string): Promise<void> {
  const res = await fetch(`${BASE}/parents/${id}/students/${studentId}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await parentError(res, msg('Failed to unlink student'));
}

// --- Portals ----------------------------------------------------------------

async function portalGet<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to load {path}', { path }));
  }
  return (await res.json()) as T;
}

async function portalPost<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...authHeader() } });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to {path}', { path }));
  }
  return (await res.json()) as T;
}

// Teacher portal
export const apiTeacherMe = () => portalGet<{ teacher: Teacher }>('/portal/teacher/me');
export const apiTeacherClasses = () => portalGet<{ classes: ClassItem[] }>('/portal/teacher/classes');
export const apiTeacherStudents = () => portalGet<{ students: Student[] }>('/portal/teacher/students');
export const apiTeacherSchedule = () => portalGet<{ slots: TimetableSlot[]; days: string[] }>('/portal/teacher/schedule');
export const apiTeacherExams = () => portalGet<{ exams: Exam[] }>('/portal/teacher/exams');
export const apiTeacherGrades = () => portalGet<{ grades: Grade[] }>('/portal/teacher/grades');
export const apiTeacherAttendanceToday = () => portalGet<{ sessions: AttendanceSession[] }>('/portal/teacher/attendance/today');
export const apiTeacherHonoraires = () => portalGet<{ payments: TeacherPayment[]; summary: TeacherPaymentSummary }>('/portal/teacher/honoraires');

// Student portal
export const apiStudentMe = () => portalGet<{ student: Student }>('/portal/student/me');
export const apiStudentClasses = () => portalGet<{ classes: ClassItem[] }>('/portal/student/classes');
export const apiStudentSchedule = () => portalGet<{ slots: TimetableSlot[]; days: string[] }>('/portal/student/schedule');
export const apiStudentGrades = (academicYearId?: string) =>
  portalGet<{ grades: Grade[] }>(`/portal/student/grades${academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : ''}`);
export const apiStudentAttendance = (academicYearId?: string) =>
  portalGet<{ sessions: AttendanceSession[] }>(`/portal/student/attendance${academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : ''}`);
export const apiStudentPayments = (academicYearId?: string) =>
  portalGet<{ payments: Payment[] }>(`/portal/student/payments${academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : ''}`);
export const apiStudentExams = () => portalGet<{ exams: Exam[] }>('/portal/student/exams');

// Parent portal
export const apiParentMe = () => portalGet<{ parent: Parent }>('/portal/parent/me');
export const apiParentPortalChildren = () => portalGet<{ children: ParentChild[] }>('/portal/parent/children');
export const apiParentChildGrades = (studentId: string, academicYearId?: string) =>
  portalGet<{ grades: Grade[] }>(`/portal/parent/child/${studentId}/grades${academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : ''}`);
export const apiParentChildAttendance = (studentId: string, academicYearId?: string) =>
  portalGet<{ sessions: AttendanceSession[] }>(`/portal/parent/child/${studentId}/attendance${academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : ''}`);
export const apiParentChildPayments = (studentId: string, academicYearId?: string) =>
  portalGet<{ payments: Payment[] }>(`/portal/parent/child/${studentId}/payments${academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : ''}`);

// Notifications + dashboards (the gateway aggregates these over the bus)
export interface PortalNotification {
  id: string;
  userEmail: string;
  kind: string;
  title: string;
  message: string;
  link: string | null;
  read: boolean;
  createdAt: string;
  /** Facts of the notice; see utils/notificationText.ts. Null when it is only its text. */
  data?: Record<string, unknown> | null;
}
export interface TeacherDashboardData {
  teacher: Teacher;
  classesCount: number;
  studentsCount: number;
  todaySessions: AttendanceSession[];
  upcomingSlots: TimetableSlot[];
  honoraires: { totalUnpaid: number; totalPaid: number; pendingCount: number };
  notifications: PortalNotification[];
  unreadNotifications: number;
}
export interface UpcomingEvent { kind: 'exam' | 'slot'; id: string; title: string; date: string; time: string | null; className: string | null }
export interface StudentDashboardData {
  student: Student;
  classesCount: number;
  upcomingEvents: UpcomingEvent[];
  gradesCount: number;
  attendanceRate: number | null;
  pendingPaymentsCount: number;
  balance: number | null;
  notifications: PortalNotification[];
  unreadNotifications: number;
}
export interface ChildProgress {
  id: string;
  name: string;
  gradesCount: number;
  attendanceRate: number | null;
  pendingPaymentsCount: number;
  balance: number | null;
}
export interface ParentDashboardData {
  parent: Parent;
  unreadNotifications: number;
  notifications: PortalNotification[];
  children: ChildProgress[];
}
export type PortalRole = 'teacher' | 'student' | 'parent';

export const apiTeacherDashboard = () => portalGet<TeacherDashboardData>('/portal/teacher/dashboard');
export const apiStudentDashboard = () => portalGet<StudentDashboardData>('/portal/student/dashboard');
export const apiParentDashboard = () => portalGet<ParentDashboardData>('/portal/parent/dashboard');
export const apiPortalNotifications = (portal: PortalRole) => portalGet<{ notifications: PortalNotification[]; unread: number }>(`/portal/${portal}/notifications`);
export const apiPortalUnreadNotifications = (portal: PortalRole) => portalGet<{ count: number }>(`/portal/${portal}/notifications/unread-count`);
export const apiMarkNotificationRead = (portal: PortalRole, id: string) => portalPost<{ id: string; read: boolean }>(`/portal/${portal}/notifications/${encodeURIComponent(id)}/read`);
export const apiMarkAllNotificationsRead = (portal: PortalRole) => portalPost<{ count: number }>(`/portal/${portal}/notifications/read-all`);

/** POST /notifications/broadcast — Admin/Manager system announcement to every tenant user. */
export async function apiBroadcastNotification(input: { title: string; message?: string; link?: string }): Promise<{ count: number }> {
  const res = await fetch(`${BASE}/notifications/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? translate('Broadcast failed'));
  return res.json();
}

// Course materials (teacher uploads AND text posts per course — same feed, `kind` tells them apart)
export type CourseMaterialKind = 'file' | 'post';
export interface CourseMaterial {
  id: string;
  courseId: string;
  /** The class this row belongs to; null = course-wide (visible to every class). */
  classId: string | null;
  kind: CourseMaterialKind;
  title: string;
  description: string | null;
  /** The post body, when kind === 'post'; null for files. */
  content: string | null;
  /** null for a post — it has no attached file. */
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}
/**
 * Throws on failure rather than degrading to an empty list: the course's
 * "Fichiers" tab is the only surface for these files, so a 403 or a server
 * error must read as an error, not as "this course has no documents".
 */
export const apiListCourseMaterials = (courseId: string, classId?: string) =>
  portalGet<{ materials: CourseMaterial[] }>(
    `/materials?courseId=${encodeURIComponent(courseId)}${classId ? `&classId=${encodeURIComponent(classId)}` : ''}`,
  );
export async function apiUploadCourseMaterial(payload: {
  courseId: string; classId?: string; title: string; description?: string; originalName: string; mimeType?: string; data: string;
}): Promise<{ material: CourseMaterial }> {
  const res = await fetch(`${BASE}/materials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Upload failed'));
  }
  return (await res.json()) as { material: CourseMaterial };
}
export async function apiOpenMaterialFile(id: string, originalName: string): Promise<void> {
  const res = await fetch(`${BASE}/materials/${encodeURIComponent(id)}/file`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load the file'));
  }
  const { material } = (await res.json()) as { material: CourseMaterial & { dataBase64: string } };
  const bytes = Uint8Array.from(atob(material.dataBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: material.mimeType ?? 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = originalName || material.originalName || 'material';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export async function apiPostCourseMessage(payload: {
  courseId: string; classId?: string; title: string; content: string;
}): Promise<{ material: CourseMaterial }> {
  const res = await fetch(`${BASE}/materials/posts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Post failed'));
  }
  return (await res.json()) as { material: CourseMaterial };
}
export async function apiDeleteCourseMaterial(id: string): Promise<{ id: string; deleted: boolean }> {
  const res = await fetch(`${BASE}/materials/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to delete the material'));
  }
  return (await res.json()) as { id: string; deleted: boolean };
}

// --- Global Search ----------------------------------------------------------

export type SearchResultType = 'student' | 'teacher' | 'course' | 'class' | 'grade' | 'attendance' | 'payment';
export interface SearchResultItem {
  type: SearchResultType;
  id: string;
  name: string;
  description?: string;
  url: string;
}

/** GET /search?q= — global search across entities (Enterprise/AI feature). */
export async function apiSearch(query: string, opts?: { limit?: number; types?: SearchResultType[] }): Promise<{ results: SearchResultItem[]; total: number }> {
  const qs = new URLSearchParams({ q: query });
  if (opts?.limit) qs.set('limit', String(opts.limit));
  if (opts?.types?.length) qs.set('types', opts.types.join(','));
  const res = await fetch(`${BASE}/search?${qs}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Search failed'));
  }
  return (await res.json()) as { results: SearchResultItem[]; total: number };
}

// --- Analytics --------------------------------------------------------------

export interface Analytics {
  summary: { totalStudents: number; totalTeachers: number; totalClasses: number; totalCourses: number; totalPayments: number; totalOverduePayments: number };
  trends: { studentsOverTime: Array<{ month: string; count: number }>; paymentsOverTime: Array<{ month: string; amount: number }> };
  attendance: { overallRate: number; byClass: Array<{ className: string; rate: number }> };
  grades: { averageGrade: number; distribution: { A: number; B: number; C: number; D: number; F: number } };
  finance: { totalCollected: number; totalDue: number; overdueCount: number };
}

/** GET /analytics — roll-up for one academic year (the active one when omitted). Enterprise/AI feature. */
export async function apiGetAnalytics(academicYearId?: string): Promise<Analytics> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/analytics${qs}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load analytics'));
  }
  return (await res.json()) as Analytics;
}

/** GET /analytics/export?format=csv — download the report for the same year as CSV. */
export async function apiExportAnalyticsCsv(academicYearId?: string): Promise<void> {
  const year = academicYearId ? `&academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/analytics/export?format=csv${year}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Export failed'));
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'analytics.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Statistics module (/statistics/*). Hand-mirrors packages/contracts/src/
// statistics.ts (the SPA never imports @eduscola/contracts) — keep in sync.
// ---------------------------------------------------------------------------

export type StatisticsMetricStatus = 'ok' | 'insufficient' | 'unavailable';
export type StatisticsMetricReason =
  | 'no_academic_year' | 'no_previous_year' | 'small_sample' | 'no_data' | 'source_unavailable'
  | 'unassigned_pairs_not_derivable' | 'final_results_not_reliable' | 'inconsistent_sources';
/** `value` is null whenever the figure cannot be shown — never a stand-in zero. */
export interface StatisticsMetric { value: number | null; n: number; status: StatisticsMetricStatus; reason?: StatisticsMetricReason }
export interface StatisticsPeriod { academicYearId: string | null; academicYearName: string | null; previousAcademicYearId: string | null; previousAcademicYearName: string | null }
export interface StatisticsQuality {
  demoExcluded: { programs: number; groups: number; courses: number; students: number };
  unavailableSources: string[];
}
export interface StatisticsCountItem { id: string; name: string | null; count: number }
export interface StatisticsOverview { period: StatisticsPeriod; enrolled: StatisticsMetric; change: StatisticsMetric; teachers: StatisticsMetric; groupsWithoutAssignment: StatisticsMetric; quality: StatisticsQuality }
export interface StatisticsEnrollment {
  period: StatisticsPeriod; enrolled: StatisticsMetric; enrollmentRows: number; previousEnrolled: StatisticsMetric;
  change: StatisticsMetric; reEnrollment: StatisticsMetric; byProgram: StatisticsCountItem[]; byGroup: StatisticsCountItem[];
  gender: Array<{ key: 'female' | 'male' | 'other' | 'unspecified'; count: number }>;
  nationality: Array<{ key: string; count: number }>; quality: StatisticsQuality;
}
export interface StatisticsTeachers {
  period: StatisticsPeriod; teachers: StatisticsMetric; previousTeachers: StatisticsMetric;
  assignments: { pairs: number; teachersAssigned: number; groupsInYear: number; groupsWithoutAssignment: StatisticsMetric; perTeacher: Array<{ bucket: '1' | '2' | '3-4' | '5+'; teachers: number }> };
  unassignedPairs: StatisticsMetric; quality: StatisticsQuality;
}
export interface StatisticsGrades {
  period: StatisticsPeriod; pairCoverage: StatisticsMetric; studentCoverage: StatisticsMetric;
  ccNotes: { n: number; mean: StatisticsMetric; bins: Array<{ from: number; to: number; count: number }>; status: StatisticsMetricStatus; reason?: StatisticsMetricReason };
  examMarks: number; finalResults: StatisticsMetric; quality: StatisticsQuality;
}
export interface StatisticsAttendance {
  period: StatisticsPeriod; rate: StatisticsMetric; sessions: number; present: number; absent: number; justified: number;
  byGroup: Array<{ id: string; name: string | null; present: number; absent: number; rate: StatisticsMetric }>;
  byMonth: Array<{ month: string; present: number; absent: number }>; quality: StatisticsQuality;
}
export interface StatisticsFinance {
  period: StatisticsPeriod; currency: 'TND'; billed: number; collected: number; outstanding: number; refunded: number;
  collectionRate: StatisticsMetric; overdue: { amount: number; count: number }; charges: number;
  byFeeType: Array<{ feeType: string; billed: number; collected: number; outstanding: number }>;
  byMonth: Array<{ month: string; billed: number; collected: number }>; partialWithoutReceipts: number; quality: StatisticsQuality;
}
export interface StatisticsBySection {
  overview: StatisticsOverview; enrollment: StatisticsEnrollment; teachers: StatisticsTeachers;
  grades: StatisticsGrades; attendance: StatisticsAttendance; finance: StatisticsFinance;
}
export type StatisticsSection = keyof StatisticsBySection;

/** An error that keeps the HTTP status, so the page can tell "forbidden" from "failed". */
export class StatisticsError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function apiStatistics<S extends StatisticsSection>(section: S, academicYearId?: string | null): Promise<StatisticsBySection[S]> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/statistics/${section}${qs}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new StatisticsError(translate('Failed to load statistics ({section})', { section }), res.status);
  }
  return (await res.json()) as StatisticsBySection[S];
}

// --- Dashboard widgets (Tableau de bord) -------------------------------------

export interface DashboardStats {
  enrolments: {
    total: number;
    byProgram: Array<{ programId: string; programName: string; count: number }>;
  };
  successRate: { totalGrades: number; passed: number; rate: number };
  nationality: Array<{ nationality: string; count: number }>;
}

/** GET /dashboard/stats — enrolments/success-rate/nationality, Admin/Manager only. */
export async function apiGetDashboardStats(academicYearId?: string): Promise<DashboardStats> {
  const qs = academicYearId ? `?academicYearId=${encodeURIComponent(academicYearId)}` : '';
  const res = await fetch(`${BASE}/dashboard/stats${qs}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load dashboard statistics'));
  }
  return (await res.json()) as DashboardStats;
}

export interface DashboardUpcomingEvent {
  id: string;
  kind: 'event' | 'exam' | 'announcement';
  title: string;
  date: string;
  time: string | null;
  meta: string | null;
  eventType?: string;
}

/** GET /dashboard/upcoming-events — merged calendar events + exams + recent announcements. */
export async function apiGetDashboardUpcomingEvents(params?: { academicYearId?: string; days?: number; limit?: number }): Promise<DashboardUpcomingEvent[]> {
  const qs = new URLSearchParams();
  if (params?.academicYearId) qs.set('academicYearId', params.academicYearId);
  if (params?.days) qs.set('days', String(params.days));
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/dashboard/upcoming-events${suffix}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load upcoming events'));
  }
  return (await res.json()).events as DashboardUpcomingEvent[];
}

export type ConvocationTarget = 'all-students' | 'class' | 'all-teachers' | 'all-staff';

export interface SendConvocationInput {
  examId: string;
  target: ConvocationTarget;
  classId?: string;
  subject?: string;
  message?: string;
}

export interface SendConvocationResult {
  recipientCount: number;
  sent: number;
  failed: number;
}

/** POST /dashboard/send-convocation — email a targeted group the details of an exam. */
export async function apiSendConvocation(input: SendConvocationInput): Promise<SendConvocationResult> {
  const res = await fetch(`${BASE}/dashboard/send-convocation`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to send convocation'));
  }
  return (await res.json()) as SendConvocationResult;
}

// --- AI Assistant -----------------------------------------------------------

export type AiContext = 'general' | 'students' | 'teachers' | 'classes' | 'grades' | 'attendance' | 'payments';
export interface AssistantAnswer {
  answer: string;
  confidence?: number;
  sources?: string[];
}
/** Where the asker is (mirror of contracts `AssistantPageSchema`). */
export interface AssistantPage {
  url?: string;
  path: string;
  title?: string;
  heading?: string;
  tabs?: string[];
  dialog?: string;
}

/** POST /ai/ask — ask the assistant a question (Enterprise/AI feature). */
export async function apiAskAssistant(question: string, context?: AiContext, page?: AssistantPage): Promise<AssistantAnswer> {
  const res = await fetch(`${BASE}/ai/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ question, ...(context ? { context } : {}), ...(page ? { page } : {}) }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('The assistant could not answer right now.'));
  }
  return (await res.json()) as AssistantAnswer;
}

// --- Operational assistant (right sidebar) -----------------------------------
// Mirrors packages/contracts/src/ai-assistant.ts. The browser only ever talks to
// /ai/assistant/*: the model and the MCP tools live behind the gateway.

export type AssistantRisk = 'low' | 'medium' | 'high' | 'critical';
export type AssistantActionStatus = 'pending' | 'executing' | 'executed' | 'failed' | 'stale' | 'rejected' | 'expired';
export interface AssistantChange { label: string; labelFr?: string; before: string | null; after: string | null }
export interface AssistantAction {
  id: string;
  conversationId: string | null;
  tool: string;
  title: string;
  titleFr: string;
  summary: string;
  risk: AssistantRisk;
  status: AssistantActionStatus;
  changes: AssistantChange[];
  confirmationCode: string | null;
  error: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
}
export interface AssistantToolTrace { tool: string; title: string; ok: boolean }
export interface AssistantChatMessage { id: string; role: 'user' | 'assistant'; text: string; tools: AssistantToolTrace[]; actionIds: string[]; createdAt: string }
export interface AssistantConversation { id: string; title: string; updatedAt: string }
/** The user's screen as the assistant reads it (mirror of contracts `AssistantScreenSchema`). */
export type AssistantUiRole = 'button' | 'link' | 'tab' | 'textbox' | 'textarea' | 'select' | 'checkbox' | 'radio' | 'option' | 'menuitem';
export type AssistantScreenNode =
  | { text: string }
  | { ref: string; role: AssistantUiRole; name: string; type?: string; value?: string; options?: string[]; checked?: boolean; selected?: boolean; disabled?: boolean; required?: boolean; approval?: boolean };
export interface AssistantScreen { scope: 'page' | 'dialog'; dialog?: string; nodes: AssistantScreenNode[]; truncated?: boolean }
/** A step the browser carries out on the user's screen for the assistant (mirror of contracts `AssistantUiStep`). */
export type AssistantUiStep =
  | { callId: string; kind: 'navigate'; path: string; label: { en: string; fr: string } }
  | { callId: string; kind: 'click'; ref: string }
  | { callId: string; kind: 'fill'; fields: Array<{ ref: string; value: string }> };
export interface AssistantChatReply {
  conversation: AssistantConversation;
  /** Null while the browser still has steps to carry out (`turn`). */
  message: AssistantChatMessage | null;
  actions: AssistantAction[];
  turn: { id: string; text: string; steps: AssistantUiStep[] } | null;
}

/** A refused approval still says what became of the action (expired, stale, already run…). */
export class AssistantRequestError extends Error {
  constructor(message: string, readonly status: number, readonly action?: AssistantAction) {
    super(message);
  }
}

async function assistantCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/ai/assistant${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...authHeader() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const err = await res.json().catch(() => ({}));
    throw new AssistantRequestError(typeof err.message === 'string' ? err.message : translate('The assistant could not answer right now.'), res.status, err.action);
  }
  return (await res.json()) as T;
}

export const apiAssistantChat = (message: string, opts: { conversationId?: string; page?: AssistantPage; screen?: AssistantScreen; language?: 'fr' | 'en' }) =>
  assistantCall<AssistantChatReply>('POST', '/chat', { message, ...opts });
/** The browser carried out a turn's screen steps: their results and the screen as it is now. */
export const apiAssistantContinue = (turnId: string, body: { results: Array<{ callId: string; ok: boolean; note: string }>; page?: AssistantPage; screen?: AssistantScreen; stop?: boolean }) =>
  assistantCall<AssistantChatReply>('POST', `/turns/${encodeURIComponent(turnId)}/continue`, body);
export const apiAssistantConversations = () => assistantCall<{ conversations: AssistantConversation[] }>('GET', '/conversations');
export const apiAssistantConversation = (id: string) =>
  assistantCall<{ conversation: AssistantConversation; messages: AssistantChatMessage[]; actions: AssistantAction[] }>('GET', `/conversations/${encodeURIComponent(id)}`);
export const apiAssistantDeleteConversation = (id: string) => assistantCall<{ deleted: boolean }>('DELETE', `/conversations/${encodeURIComponent(id)}`);
export const apiAssistantApprove = (id: string, confirmation?: string) =>
  assistantCall<{ action: AssistantAction }>('POST', `/actions/${encodeURIComponent(id)}/approve`, confirmation ? { confirmation } : {});
export const apiAssistantReject = (id: string) => assistantCall<{ action: AssistantAction }>('POST', `/actions/${encodeURIComponent(id)}/reject`, {});

// --- ISO 21001 & Competency -------------------------------------------------

export type IsoRequirementStatus = 'draft' | 'implemented' | 'under-review' | 'compliant' | 'non-compliant';
export interface IsoRequirement { id: string; clause: string; title: string; description: string | null; status: IsoRequirementStatus; evidence: string[]; kpi: string | null; createdAt: string; updatedAt: string }
export interface IsoRequirementInput { clause: string; title: string; description?: string | null; status?: IsoRequirementStatus; evidence?: string[]; kpi?: string | null }
export interface IsoComplianceSummary { total: number; compliant: number; nonCompliant: number; inProgress: number; percentage: number }

export type AuditStatus = 'scheduled' | 'in-progress' | 'completed';
export interface Audit { id: string; title: string; date: string; scope: string; findings: string | null; status: AuditStatus; correctiveActions: string[]; createdAt: string; updatedAt: string }
export interface AuditInput { title: string; date: string; scope: string; findings?: string | null; status?: AuditStatus; correctiveActions?: string[] }

export type CompetencyLevel = 'beginner' | 'intermediate' | 'advanced' | 'expert';
export interface Competency { id: string; code: string; name: string; description: string | null; level: CompetencyLevel | null; category: string | null; courseCount: number; createdAt: string; updatedAt: string }
export interface CompetencyInput { code: string; name: string; description?: string | null; level?: CompetencyLevel | null; category?: string | null }
export interface MappedCourse { courseId: string; courseName: string | null; weight: number | null }

export type StudentCompetencyLevel = 'not-assessed' | 'beginner' | 'intermediate' | 'advanced' | 'expert';
export interface StudentCompetency { studentId: string; studentName: string | null; competencyId: string; competencyName: string | null; level: StudentCompetencyLevel; notes: string | null; assessedBy: string | null; assessedAt: string }

async function isoErr(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}
async function isoGet<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: authHeader() });
  if (!res.ok) return isoErr(res, msg('Failed to load'));
  return (await res.json()) as T;
}
async function isoSend<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', ...authHeader() }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) return isoErr(res, msg('Request failed'));
  return (await res.json().catch(() => ({}))) as T;
}

// Requirements
export const apiListRequirements = (f?: { status?: IsoRequirementStatus; clause?: string }) => {
  const qs = new URLSearchParams(); if (f?.status) qs.set('status', f.status); if (f?.clause) qs.set('clause', f.clause);
  return isoGet<{ requirements: IsoRequirement[] }>(`/iso/requirements${qs.toString() ? `?${qs}` : ''}`).then((r) => r.requirements);
};
export const apiCreateRequirement = (input: IsoRequirementInput) => isoSend<{ requirement: IsoRequirement }>('POST', '/iso/requirements', input).then((r) => r.requirement);
export const apiUpdateRequirement = (id: string, patch: Partial<IsoRequirementInput>) => isoSend<{ requirement: IsoRequirement }>('PATCH', `/iso/requirements/${id}`, patch).then((r) => r.requirement);
export const apiDeleteRequirement = (id: string) => isoSend<void>('DELETE', `/iso/requirements/${id}`);
export const apiAddEvidence = (id: string, evidence: string) => isoSend<{ requirement: IsoRequirement }>('POST', `/iso/requirements/${id}/evidence`, { evidence }).then((r) => r.requirement);
export const apiCompliance = () => isoGet<{ summary: IsoComplianceSummary }>('/iso/compliance').then((r) => r.summary);

// Audits
export const apiListAudits = () => isoGet<{ audits: Audit[] }>('/iso/audits').then((r) => r.audits);
export const apiCreateAudit = (input: AuditInput) => isoSend<{ audit: Audit }>('POST', '/iso/audits', input).then((r) => r.audit);
export const apiUpdateAudit = (id: string, patch: Partial<AuditInput>) => isoSend<{ audit: Audit }>('PATCH', `/iso/audits/${id}`, patch).then((r) => r.audit);
export const apiCompleteAudit = (id: string, body: { findings?: string; correctiveActions?: string[] }) => isoSend<{ audit: Audit }>('POST', `/iso/audits/${id}/complete`, body).then((r) => r.audit);
export const apiDeleteAudit = (id: string) => isoSend<void>('DELETE', `/iso/audits/${id}`);

// Competencies
export const apiListCompetencies = (f?: { category?: string; level?: CompetencyLevel }) => {
  const qs = new URLSearchParams(); if (f?.category) qs.set('category', f.category); if (f?.level) qs.set('level', f.level);
  return isoGet<{ competencies: Competency[] }>(`/iso/competencies${qs.toString() ? `?${qs}` : ''}`).then((r) => r.competencies);
};
export const apiCreateCompetency = (input: CompetencyInput) => isoSend<{ competency: Competency }>('POST', '/iso/competencies', input).then((r) => r.competency);
export const apiUpdateCompetency = (id: string, patch: Partial<CompetencyInput>) => isoSend<{ competency: Competency }>('PATCH', `/iso/competencies/${id}`, patch).then((r) => r.competency);
export const apiDeleteCompetency = (id: string) => isoSend<void>('DELETE', `/iso/competencies/${id}`);
export const apiCompetencyCourses = (id: string) => isoGet<{ courses: MappedCourse[] }>(`/iso/competencies/${id}/courses`).then((r) => r.courses);
export const apiMapCompetencyCourse = (id: string, courseId: string, weight?: number) => isoSend('POST', `/iso/competencies/${id}/map`, { courseId, ...(weight !== undefined ? { weight } : {}) });
export const apiUnmapCompetencyCourse = (id: string, courseId: string) => isoSend('DELETE', `/iso/competencies/${id}/map/${courseId}`);
export const apiCompetencyStudents = (id: string) => isoGet<{ students: StudentCompetency[] }>(`/iso/competencies/${id}/students`).then((r) => r.students);

// Student assessment
export const apiStudentCompetencies = (studentId: string) => isoGet<{ competencies: StudentCompetency[] }>(`/iso/students/${studentId}/competencies`).then((r) => r.competencies);
export const apiAssessStudent = (studentId: string, body: { competencyId: string; level: StudentCompetencyLevel; assessedBy?: string; notes?: string }) => isoSend<{ assessment: StudentCompetency }>('POST', `/iso/students/${studentId}/assess`, body).then((r) => r.assessment);

// Student portal
export const apiStudentMyCompetencies = () => isoGet<{ competencies: StudentCompetency[] }>('/portal/student/competencies').then((r) => r.competencies);

// --- Branding (white-label) -------------------------------------------------

export interface Branding {
  tenantId: string;
  name: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  /** Sign-in palette. Always present — the server falls back to the defaults.
   *  When a non-default theme is selected these are already the theme's colours. */
  primaryColor: string;
  secondaryColor: string;
  loginBackground: string | null;
  /** Effective theme id (tier-clamped), 'default' when none. */
  theme: string;
  /** Whether the effective theme is dark → the app toggles the `dark` class. */
  dark: boolean;
  /** Whether generated documents (attestations, receipts, …) carry the logo. Default true. */
  showLogoOnDocuments: boolean;
  /** Grade lists order + write names by last name ("Nom Prénom", default) or first name (feedback #551). */
  studentNameOrder?: 'first' | 'last';
  /** The school's own stored colours, independent of the selected theme (see BrandingResponse). */
  customPrimaryColor?: string;
  customSecondaryColor?: string;
}

/** Mirrors the contract defaults (the web app deliberately does not import
 *  @eduscola/contracts). Must match DEFAULT_PRIMARY/SECONDARY_COLOR there and
 *  the :root values in index.css. */
export const DEFAULT_PRIMARY_COLOR = '#0A66E0';
export const DEFAULT_SECONDARY_COLOR = '#06B6D4';

/** What the PUBLIC branding endpoint returns — no tenant id, no internals. */
export interface PublicBranding {
  tenantName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  loginBackground: string | null;
  /** Effective theme id (tier-clamped) so the sign-in page paints the theme. */
  theme: string;
  /** Whether the effective theme is dark → the login page toggles `dark`. */
  dark: boolean;
}

/**
 * GET /tenants/branding — the sign-in page's branding, with NO token.
 *
 * The tenant is resolved server-side from the request's subdomain, so this works
 * on {tenant}.<domain> with no client-side parsing. On the apex (or any host
 * that names no tenant) the server answers 400/404 and the caller falls back to
 * default EduScola branding — never an error the user sees.
 */
export async function apiGetPublicBranding(tenantCode?: string): Promise<PublicBranding | null> {
  if (noPublicTenant(tenantCode)) return null;
  // MUST send X-Tenant-Code: the SPA calls the gateway on the APEX origin
  // (VITE_GATEWAY_URL), so the request's Host is the apex and resolves to no
  // tenant — the browser's subdomain only appears in the address bar. The
  // header (from window.location) is how the server learns whose sign-in page
  // this is, and it outranks the Host exactly like every authenticated call.
  // No credentials: a public lookup must not carry a session — a cookie for ANOTHER school makes the host/token
  // guard answer 403 on the apex (same-origin) even though the school exists.
  const res = await fetch(`${BASE}/tenants/branding`, { headers: tenantHeader(tenantCode), credentials: 'omit' });
  // 404 (no such school) and 400 (no school named) are the only answers that mean
  // "nothing here". Anything else — 429, 5xx, a gateway restart — is a TRANSIENT
  // failure and must not be shown as "Institution not found", so it throws.
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(translate('Branding unavailable ({status})', { status: res.status }));
  return (await res.json()) as PublicBranding;
}

/** GET /branding — this tenant's logo + favicon (any authenticated member). */
export async function apiGetBranding(): Promise<Branding> {
  const res = await fetch(`${BASE}/branding`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load branding'));
  }
  return (await res.json()).branding as Branding;
}

/** PUT /branding — upload/clear logo and/or favicon (Admin only). */
export async function apiUpdateBranding(patch: {
  logoUrl?: string | null;
  faviconUrl?: string | null;
  primaryColor?: string | null;
  secondaryColor?: string | null;
  loginBackground?: string | null;
  showLogoOnDocuments?: boolean;
  studentNameOrder?: 'first' | 'last';
}): Promise<Branding> {
  const res = await fetch(`${BASE}/branding`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to save branding'));
  }
  return (await res.json()).branding as Branding;
}

// --- Themes (predefined, tier-gated) ----------------------------------------
// Mirrors packages/contracts/src/theme.ts (the web app deliberately does not
// import @eduscola/contracts). The catalogue itself is fetched from the server —
// only these shapes are mirrored — so adding a theme never touches the frontend.

export type ThemeMode = 'light' | 'dark';
export interface ThemeColors {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  text: string;
  sidebar: string;
  header: string;
  card: string;
  border: string;
}
export interface ThemeListEntry {
  id: string;
  name: string;
  description: string;
  requires: SubscriptionTier;
  mode: ThemeMode;
  colors: ThemeColors;
  /** Whether this tenant's tier may select it. */
  available: boolean;
}
export interface ThemeListResponse {
  themes: ThemeListEntry[];
  current: string;
  tier: SubscriptionTier;
}

/** GET /tenants/themes — the catalogue with per-tier availability + the current pick. */
export async function apiListThemes(): Promise<ThemeListResponse> {
  const res = await fetch(`${BASE}/tenants/themes`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load themes'));
  }
  return (await res.json()) as ThemeListResponse;
}

/** PUT /tenants/theme — select a theme (Admin only). Returns the effective theme. */
export async function apiSetTheme(themeId: string): Promise<{ current: string; mode: ThemeMode; colors: ThemeColors }> {
  const res = await fetch(`${BASE}/tenants/theme`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ themeId }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? translate('Failed to apply theme'));
  }
  return (await res.json()) as { current: string; mode: ThemeMode; colors: ThemeColors };
}

// --- Blog / News CMS (Admin) ------------------------------------------------

export interface BlogPost {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  coverImage: string | null;
  publishedAt: string | null;
  author: string | null;
  tags: string[];
  views: number;
  createdAt: string;
  updatedAt: string;
}

export interface BlogPostInput {
  title: string;
  slug?: string;
  content: string;
  excerpt?: string | null;
  coverImage?: string | null;
  publishedAt?: string | null;
  author?: string | null;
  tags?: string[];
}

async function blogError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /blog/admin/posts — ALL posts incl. drafts (Admin). */
export async function apiListBlogPosts(search?: string): Promise<BlogPost[]> {
  const qs = search ? `?search=${encodeURIComponent(search)}` : '';
  const res = await fetch(`${BASE}/blog/admin/posts${qs}`, { headers: authHeader() });
  if (!res.ok) return blogError(res, msg('Failed to load posts'));
  return (await res.json()).posts as BlogPost[];
}

/** POST /blog/posts — create a post (Admin). */
export async function apiCreateBlogPost(input: BlogPostInput): Promise<BlogPost> {
  const res = await fetch(`${BASE}/blog/posts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return blogError(res, msg('Failed to create post'));
  return (await res.json()).post as BlogPost;
}

/** PATCH /blog/posts/:id — update a post (Admin). */
export async function apiUpdateBlogPost(id: string, patch: Partial<BlogPostInput>): Promise<BlogPost> {
  const res = await fetch(`${BASE}/blog/posts/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return blogError(res, msg('Failed to update post'));
  return (await res.json()).post as BlogPost;
}

/** DELETE /blog/posts/:id — remove a post (Admin). */
export async function apiDeleteBlogPost(id: string): Promise<void> {
  const res = await fetch(`${BASE}/blog/posts/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await blogError(res, msg('Failed to delete post'));
}

// --- Contact inbox (Admin) --------------------------------------------------

export type ContactStatus = 'new' | 'read' | 'replied';

export interface ContactInquiry {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  subject: string | null;
  message: string;
  status: ContactStatus;
  reply: string | null;
  createdAt: string;
  updatedAt: string;
}

async function contactError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /contact/inquiries — the staff inbox (Admin). */
export async function apiListInquiries(status?: ContactStatus): Promise<ContactInquiry[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(`${BASE}/contact/inquiries${qs}`, { headers: authHeader() });
  if (!res.ok) return contactError(res, msg('Failed to load inquiries'));
  return (await res.json()).inquiries as ContactInquiry[];
}

/** PATCH /contact/inquiries/:id — update status and/or reply (Admin). */
export async function apiUpdateInquiry(id: string, patch: { status?: ContactStatus; reply?: string | null }): Promise<ContactInquiry> {
  const res = await fetch(`${BASE}/contact/inquiries/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return contactError(res, msg('Failed to update inquiry'));
  return (await res.json()).inquiry as ContactInquiry;
}

/** DELETE /contact/inquiries/:id — remove an inquiry (Admin). */
export async function apiDeleteInquiry(id: string): Promise<void> {
  const res = await fetch(`${BASE}/contact/inquiries/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await contactError(res, msg('Failed to delete inquiry'));
}

// --- Feedback + AI Fixer (Enterprise, @Feature('ai-fixer')) ------------------

export type FeedbackType = 'bug' | 'display' | 'other';
export type FeedbackStatus = 'pending' | 'analyzing' | 'fixing' | 'resolved' | 'failed';

export interface Feedback {
  id: string;
  userId: string | null;
  tenantId: string;
  type: FeedbackType;
  description: string;
  pageUrl: string | null;
  screenshotUrl: string | null;
  status: FeedbackStatus;
  resolutionLog: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackInput {
  type: FeedbackType;
  description: string;
  pageUrl?: string;
  screenshotUrl?: string;
}

async function feedbackError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** POST /feedback — submit feedback from the widget (any authenticated user). */
export async function apiSubmitFeedback(input: FeedbackInput): Promise<Feedback> {
  const res = await fetch(`${BASE}/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return feedbackError(res, msg('Failed to submit feedback'));
  return (await res.json()).feedback as Feedback;
}

/** GET /feedback — the caller's own feedback (widget history). */
export async function apiListMyFeedback(): Promise<Feedback[]> {
  const res = await fetch(`${BASE}/feedback`, { headers: authHeader() });
  if (!res.ok) return feedbackError(res, msg('Failed to load feedback'));
  return (await res.json()).feedbacks as Feedback[];
}

/** GET /feedback/admin — all feedback for triage (Admin). */
export async function apiAdminListFeedback(status?: FeedbackStatus): Promise<Feedback[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(`${BASE}/feedback/admin${qs}`, { headers: authHeader() });
  if (!res.ok) return feedbackError(res, msg('Failed to load feedback'));
  return (await res.json()).feedbacks as Feedback[];
}

/** PATCH /feedback/:id/status — manually set status / resolution log (Admin). */
export async function apiUpdateFeedbackStatus(id: string, status: FeedbackStatus, resolutionLog?: string | null): Promise<Feedback> {
  const res = await fetch(`${BASE}/feedback/${id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ status, ...(resolutionLog !== undefined ? { resolutionLog } : {}) }),
  });
  if (!res.ok) return feedbackError(res, msg('Failed to update feedback'));
  return (await res.json()).feedback as Feedback;
}

/** POST /feedback/:id/fix — queue this feedback for an AI fix (Admin). */
export async function apiTriggerFeedbackFix(id: string): Promise<{ feedback: Feedback; queued: boolean }> {
  const res = await fetch(`${BASE}/feedback/${id}/fix`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return feedbackError(res, msg('Failed to trigger the AI fix'));
  return (await res.json()) as { feedback: Feedback; queued: boolean };
}

// ============================================================================
// PUBLIC marketing surface — no auth. The tenant is resolved server-side from
// the subdomain / X-Tenant-Code (tenantHeader) or the gateway's PUBLIC_TENANT_CODE
// fallback in dev. These power the public site (programs, blog, contact form).
// ============================================================================

function publicHeader(tenantCode?: string): Record<string, string> {
  return { ...tenantHeader(tenantCode) };
}

/**
 * True on a real deployment's apex/www (VITE_PUBLIC_DOMAIN set, host names no
 * school): a tenant-scoped public call can only 400 there, so callers return
 * their empty result WITHOUT the request — it used to print three red 400s in
 * the console of every visit to www.eduscola.net. Dev (no domain) still sends
 * the request so the gateway's PUBLIC_TENANT_CODE fallback keeps working.
 */
function noPublicTenant(tenantCode?: string): boolean {
  return !!(import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim() && !tenantCode?.trim() && getTenantCode() === null;
}

async function publicError(res: Response, fallback: TranslationKey): Promise<never> {
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

/** GET /public/programs — all programs, public (no auth). */
export async function apiGetPrograms(search?: string, tenantCode?: string): Promise<Program[]> {
  if (noPublicTenant(tenantCode)) return [];
  const qs = search ? `?search=${encodeURIComponent(search)}` : '';
  const res = await fetch(`${BASE}/public/programs${qs}`, { headers: publicHeader(tenantCode) });
  if (!res.ok) return publicError(res, msg('Failed to load programs'));
  return (await res.json()).programs as Program[];
}

/** GET /public/programs/:code — a single program by code, public (no auth). */
export async function apiGetProgramByCode(code: string): Promise<Program> {
  const res = await fetch(`${BASE}/public/programs/${encodeURIComponent(code)}`, { headers: publicHeader() });
  if (!res.ok) return publicError(res, msg('Program not found'));
  return (await res.json()).program as Program;
}

/** GET /blog/posts — PUBLISHED posts, public (no auth). */
export async function apiGetBlogPosts(opts: { search?: string; tag?: string; limit?: number; offset?: number } = {}): Promise<BlogPost[]> {
  if (noPublicTenant()) return [];
  const qs = new URLSearchParams();
  if (opts.search) qs.set('search', opts.search);
  if (opts.tag) qs.set('tag', opts.tag);
  if (opts.limit !== undefined) qs.set('limit', String(opts.limit));
  if (opts.offset !== undefined) qs.set('offset', String(opts.offset));
  const s = qs.toString();
  const res = await fetch(`${BASE}/blog/posts${s ? `?${s}` : ''}`, { headers: publicHeader() });
  if (!res.ok) return publicError(res, msg('Failed to load posts'));
  return (await res.json()).posts as BlogPost[];
}

/** GET /blog/posts/:slug — a single PUBLISHED post (bumps view count), public. */
export async function apiGetBlogPost(slug: string): Promise<BlogPost> {
  const res = await fetch(`${BASE}/blog/posts/${encodeURIComponent(slug)}`, { headers: publicHeader() });
  if (!res.ok) return publicError(res, msg('Post not found'));
  return (await res.json()).post as BlogPost;
}

export interface ContactInquiryInput {
  name: string;
  email: string;
  phone?: string;
  subject?: string;
  message: string;
}

// --- Self-service password reset ---------------------------------------------

/**
 * POST /auth/forgot-password — ask for a reset link. Public.
 *
 * ALWAYS resolves, whatever the server found. The endpoint deliberately answers
 * identically for a known address, an unknown one, a suspended account and a
 * throttled repeat, so that it cannot be used to discover who has an account.
 * The UI must show the same confirmation in every case — do not "improve" this
 * by surfacing a distinction the server took care not to make.
 */
export async function apiForgotPassword(email: string): Promise<void> {
  const res = await fetch(`${BASE}/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...publicHeader() },
    body: JSON.stringify({ email }),
  });
  // A 400 here means the address was not a valid email — worth showing. Anything
  // else is swallowed: a server hiccup must not be read as "no such account".
  if (res.status === 400) return publicError(res, msg('Please enter a valid email address'));
}

/** POST /auth/reset-password — redeem a link and set a new password. Public. */
export async function apiResetPassword(
  token: string,
  newPassword: string,
): Promise<{ result: 'ok' | 'expired' | 'invalid'; email?: string }> {
  const res = await fetch(`${BASE}/auth/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...publicHeader() },
    body: JSON.stringify({ token, newPassword }),
  });
  if (!res.ok) return publicError(res, msg('Could not reset your password'));
  return (await res.json()) as { result: 'ok' | 'expired' | 'invalid'; email?: string };
}

// --- Platform leads (marketing site) -----------------------------------------

/**
 * Keys mirrored by hand from `packages/contracts/src/lead.ts` — the web app
 * deliberately does not import @eduscola/contracts (same arrangement as
 * MANAGEABLE_FEATURES and the registration options). Keep the two in step: an
 * unknown key here is a 400 from the closed server-side enum.
 */
export const LEAD_MODULE_KEYS = [
  'dashboard', 'analytics', 'student-records', 'courses-programs', 'planning',
  'assessment', 'finance', 'documents', 'e-learning', 'competency', 'quality',
  'educational-intelligence', 'internships', 'alumni', 'administration',
] as const;
export type LeadModuleKey = (typeof LEAD_MODULE_KEYS)[number];

export const LEAD_TIMEFRAMES = ['immediate', 'under_3_months', '3_to_6_months', 'over_6_months', 'undecided'] as const;
export type LeadTimeframe = (typeof LEAD_TIMEFRAMES)[number];

export interface LeadInput {
  kind: 'contact' | 'demo';
  name: string;
  email: string;
  phone?: string;
  organization?: string;
  jobTitle?: string;
  country?: string;
  message?: string;
  /** Demo qualification. */
  orgType?: string;
  studentCount?: number;
  siteCount?: number;
  currentSystem?: string;
  modules?: LeadModuleKey[];
  migrationNeeded?: boolean;
  timeframe?: LeadTimeframe;
  /** Context + consent. Keys mirror UtmSchema (source/medium/campaign/term/content). */
  utm?: { source?: string; medium?: string; campaign?: string; term?: string; content?: string };
  pageUrl?: string;
  consent?: true;
  /** Anti-spam envelope — validated then discarded server-side, never stored. */
  website?: string;
  elapsedMs?: number;
  turnstileToken?: string;
}

/**
 * POST /leads — the marketing site's contact + demo forms, public (no auth).
 *
 * NOT /contact: that route belongs to the per-tenant contact plugin and needs a
 * tenant, which the apex marketing site does not have — which is why it used to
 * answer 400 and silently lose every enquiry. Leads are platform-level and land
 * in the control plane.
 *
 * Sends NO X-Tenant-Code on purpose: a lead has no tenant, and sending one from
 * a tenant subdomain would be misleading.
 */
export async function apiSubmitLead(input: LeadInput): Promise<{ received: boolean }> {
  const res = await fetch(`${BASE}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) return publicError(res, msg('Failed to send your request'));
  return (await res.json()) as { received: boolean };
}

/** POST /contact — submit a contact inquiry, public (no auth). */
export async function apiSubmitContact(input: ContactInquiryInput): Promise<ContactInquiry> {
  const res = await fetch(`${BASE}/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...publicHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return publicError(res, msg('Failed to send your message'));
  return (await res.json()).inquiry as ContactInquiry;
}

// --- Messages (internal mail) -------------------------------------------------

export type MessageAttachment =
  | { kind?: 'inline'; name: string; type: string; size: number; dataUri: string }
  | { kind: 'document-request'; requestId: string; name: string; type?: string; size?: number };
export interface Message {
  id: string;
  senderEmail: string;
  senderName: string | null;
  recipientEmail: string;
  recipientName: string | null;
  subject: string;
  body: string;
  parentMessageId: string | null;
  attachments: MessageAttachment[];
  isRead: boolean;
  starred: boolean;
  archived: boolean;
  createdAt: string;
  /** Set when this is one copy of a message sent to a whole class/programme. */
  audienceLabel: string | null;
  /** Only present in the SENT list, where the copies are collapsed into one row. */
  recipientCount?: number;
}
/** A group the CALLER is allowed to write to (mirrors MessageAudienceOption in contracts). */
export interface MessageAudience {
  kind: string;
  id: string | null;
  label: string;
}
export interface MessageDirectoryEntry {
  email: string;
  name: string;
  kind: 'teacher' | 'student' | 'parent' | 'staff';
  /** Role name of a staff account (school data, shown as-is). */
  role?: string | null;
}
export interface SendMessageInput {
  recipientEmail: string;
  recipientName?: string;
  subject: string;
  body: string;
  parentMessageId?: string;
  attachments?: MessageAttachment[];
}

async function messageError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiMessageDirectory(): Promise<MessageDirectoryEntry[]> {
  const res = await fetch(`${BASE}/messages/directory`, { headers: authHeader() });
  if (!res.ok) return messageError(res, msg('Failed to load directory'));
  return (await res.json()).directory as MessageDirectoryEntry[];
}
export async function apiInbox(folder: 'inbox' | 'archived' | 'starred' = 'inbox'): Promise<Message[]> {
  const res = await fetch(`${BASE}/messages/inbox?folder=${folder}`, { headers: authHeader() });
  if (!res.ok) return messageError(res, msg('Failed to load inbox'));
  return (await res.json()).messages as Message[];
}
export async function apiSentMessages(): Promise<Message[]> {
  const res = await fetch(`${BASE}/messages/sent`, { headers: authHeader() });
  if (!res.ok) return messageError(res, msg('Failed to load sent messages'));
  return (await res.json()).messages as Message[];
}
export async function apiUnreadCount(): Promise<number> {
  const res = await fetch(`${BASE}/messages/unread-count`, { headers: authHeader() });
  if (!res.ok) return messageError(res, msg('Failed to load unread count'));
  return (await res.json()).count as number;
}
export async function apiMessageThread(id: string): Promise<Message[]> {
  const res = await fetch(`${BASE}/messages/${id}/thread`, { headers: authHeader() });
  if (!res.ok) return messageError(res, msg('Failed to load thread'));
  return (await res.json()).messages as Message[];
}
export async function apiSendMessage(input: SendMessageInput): Promise<Message> {
  const res = await fetch(`${BASE}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return messageError(res, msg('Failed to send message'));
  return (await res.json()).message as Message;
}
/** Groups this user may address — already filtered server-side to what they may send to. */
export async function apiMessageAudiences(): Promise<MessageAudience[]> {
  const res = await fetch(`${BASE}/messages/audiences`, { headers: authHeader() });
  if (!res.ok) return messageError(res, msg('Failed to load audiences'));
  return (await res.json()).audiences as MessageAudience[];
}
export async function apiSendToAudience(input: {
  audienceKind: string;
  audienceId?: string | null;
  senderName?: string;
  subject: string;
  body: string;
  attachments?: MessageAttachment[];
}): Promise<{ batchId: string; audienceLabel: string; recipientCount: number }> {
  const res = await fetch(`${BASE}/messages/audience`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return messageError(res, msg('Failed to send to the group'));
  return (await res.json()).result;
}
/**
 * Several individually-picked people, one copy each.
 *
 * Not the audience route: those are GROUPS the server resolves and only staff
 * may address. Here the sender names the people, so every role may use it —
 * capped server-side (25) so it stays "loop a few people in" rather than a
 * broadcast. Recipients never see one another: each gets an ordinary message.
 */
export async function apiSendMessageToPeople(input: {
  recipients: Array<{ email: string; name?: string }>;
  subject: string;
  body: string;
  attachments?: MessageAttachment[];
}): Promise<{ batchId: string | null; recipientCount: number }> {
  const res = await fetch(`${BASE}/messages/people`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return messageError(res, msg('Failed to send the message'));
  return (await res.json()).result;
}
export async function apiMarkMessageRead(id: string): Promise<void> {
  const res = await fetch(`${BASE}/messages/${id}/read`, { method: 'POST', headers: authHeader() });
  if (!res.ok) await messageError(res, msg('Failed to mark as read'));
}
export async function apiStarMessage(id: string, starred: boolean): Promise<void> {
  const res = await fetch(`${BASE}/messages/${id}/star`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ starred }) });
  if (!res.ok) await messageError(res, msg('Failed to update star'));
}
export async function apiArchiveMessage(id: string, archived: boolean): Promise<void> {
  const res = await fetch(`${BASE}/messages/${id}/archive`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ archived }) });
  if (!res.ok) await messageError(res, msg('Failed to archive message'));
}
export async function apiDeleteMessage(id: string): Promise<void> {
  const res = await fetch(`${BASE}/messages/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await messageError(res, msg('Failed to delete message'));
}

// --- Health internships: Hospitals -------------------------------------------
const HEALTH_STAGES_API = `${BASE}/v1/health-university-internships/stages`;

export type HealthHospitalType = 'CHU' | 'CHR' | 'Clinique' | 'Hopital local' | 'Centre de sante' | 'Autre';
export interface HealthDepartment {
  id: string;
  hospitalId: string;
  name: string;
  nameAr: string | null;
  chefDeServiceName: string | null;
  maxQuota: number;
  currentEnrolled: number;
  isChefApproved: boolean;
  /** Locked: the server refuses a new `maxQuota` until it is unlocked. */
  placesLocked: boolean;
  authorizationDocFilename: string | null;
  isAvailableForApply?: boolean;
  missingClearances?: string[];
  /** Staff only: absent from a student's listing. */
  supervisors?: HealthDepartmentSupervisor[];
}
/** One supervision line of a department: who supervises, for which class and period. */
export interface HealthDepartmentSupervisor {
  id: string;
  departmentId: string;
  name: string;
  phones: string[];
  classLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  schedule: string | null;
  note: string | null;
}
export type HealthDepartmentSupervisorInput = Omit<HealthDepartmentSupervisor, 'id' | 'departmentId'>;
export interface HealthHospital {
  id: string;
  imageUrl: string | null;
  nameFr: string;
  nameAr: string | null;
  type: HealthHospitalType;
  region: string;
  address: string | null;
  conventionDocUrl: string | null;
  conventionDocFilename: string | null;
  encadrantName: string | null;
  encadrantEmail: string | null;
  encadrantPhone: string | null;
  isInstitutionallyApproved: boolean;
  departments: HealthDepartment[];
}
export interface HealthRegionalQuota {
  region: string;
  maxQuota: number | null;
  allocatedQuota: number;
}
export interface HealthHospitalInput {
  nameFr: string;
  nameAr?: string | null;
  type: HealthHospitalType;
  region: string;
  address?: string | null;
  imageUrl?: string | null;
  conventionDocUrl?: string | null;
  encadrantName?: string | null;
  encadrantEmail?: string | null;
  encadrantPhone?: string | null;
  departments?: Array<{ name: string; nameAr?: string | null; chefDeServiceName?: string | null; maxQuota: number }>;
}
export interface HealthHospitalPatch {
  nameFr?: string;
  nameAr?: string | null;
  type?: HealthHospitalType;
  region?: string;
  address?: string | null;
  imageUrl?: string | null;
  conventionDocUrl?: string | null;
  encadrantName?: string | null;
  encadrantEmail?: string | null;
  encadrantPhone?: string | null;
}
export interface HealthDepartmentPatch {
  name?: string;
  nameAr?: string | null;
  chefDeServiceName?: string | null;
  maxQuota?: number;
  isChefApproved?: boolean;
  placesLocked?: boolean;
}

export interface HealthApprovalDocumentInput {
  filename: string;
  dataBase64: string;
}

async function healthInternshipsError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  // Refused by the web server before the application: the body is an HTML page, not our JSON.
  if (res.status === 413) throw new Error(translate(msg('This file is too large to be sent.')));
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiListHealthHospitals(): Promise<HealthHospital[]> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals`, { headers: authHeader() });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to load hospitals'));
  return (await res.json()).hospitals as HealthHospital[];
}

export async function apiCreateHealthHospital(input: HealthHospitalInput): Promise<HealthHospital> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save hospital'));
  return (await res.json()).hospital as HealthHospital;
}

export async function apiUpdateHealthHospital(id: string, patch: HealthHospitalPatch): Promise<HealthHospital> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save hospital'));
  return (await res.json()).hospital as HealthHospital;
}

export async function apiDeleteHealthHospital(id: string): Promise<void> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to delete hospital'));
}

export async function apiUploadHealthHospitalConvention(id: string, input: HealthApprovalDocumentInput): Promise<HealthHospital> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(id)}/convention-document`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to upload the file'));
  return (await res.json()).hospital as HealthHospital;
}

export async function apiDownloadHealthHospitalConvention(id: string, filename: string): Promise<void> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(id)}/convention-document`, { headers: authHeader() });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to download the file'));
  await downloadHealthApprovalDocument(res, filename);
}

export async function apiCreateHealthDepartment(
  hospitalId: string,
  input: { name: string; nameAr?: string | null; chefDeServiceName?: string | null; maxQuota: number },
): Promise<HealthDepartment> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(hospitalId)}/departments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save department'));
  return (await res.json()).department as HealthDepartment;
}

export async function apiUpdateHealthDepartment(
  hospitalId: string,
  departmentId: string,
  patch: HealthDepartmentPatch,
): Promise<HealthDepartment> {
  const res = await fetch(
    `${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(hospitalId)}/departments/${encodeURIComponent(departmentId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save department'));
  return (await res.json()).department as HealthDepartment;
}

export async function apiDeleteHealthDepartment(hospitalId: string, departmentId: string): Promise<void> {
  const res = await fetch(
    `${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(hospitalId)}/departments/${encodeURIComponent(departmentId)}`,
    { method: 'DELETE', headers: authHeader() },
  );
  if (!res.ok) return healthInternshipsError(res, msg('Failed to delete department'));
}

const healthSupervisorsUrl = (hospitalId: string, departmentId: string, supervisorId?: string) =>
  `${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(hospitalId)}/departments/${encodeURIComponent(departmentId)}/supervisors`
  + (supervisorId ? `/${encodeURIComponent(supervisorId)}` : '');

/** Creates the supervisor, or updates it when `supervisorId` is given. */
export async function apiSaveHealthDepartmentSupervisor(
  hospitalId: string,
  departmentId: string,
  input: HealthDepartmentSupervisorInput,
  supervisorId?: string,
): Promise<HealthDepartmentSupervisor> {
  const res = await fetch(healthSupervisorsUrl(hospitalId, departmentId, supervisorId), {
    method: supervisorId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save the supervisor'));
  return (await res.json()).supervisor as HealthDepartmentSupervisor;
}

export async function apiDeleteHealthDepartmentSupervisor(hospitalId: string, departmentId: string, supervisorId: string): Promise<void> {
  const res = await fetch(healthSupervisorsUrl(hospitalId, departmentId, supervisorId), { method: 'DELETE', headers: authHeader() });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to remove the supervisor'));
}

export async function apiUploadHealthDepartmentAuthorization(
  hospitalId: string,
  departmentId: string,
  input: HealthApprovalDocumentInput,
): Promise<HealthDepartment> {
  const res = await fetch(
    `${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(hospitalId)}/departments/${encodeURIComponent(departmentId)}/authorization-document`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify(input),
    },
  );
  if (!res.ok) return healthInternshipsError(res, msg('Failed to upload the file'));
  return (await res.json()).department as HealthDepartment;
}

export async function apiDownloadHealthDepartmentAuthorization(
  hospitalId: string,
  departmentId: string,
  filename: string,
): Promise<void> {
  const res = await fetch(
    `${HEALTH_STAGES_API}/hospitals/${encodeURIComponent(hospitalId)}/departments/${encodeURIComponent(departmentId)}/authorization-document`,
    { headers: authHeader() },
  );
  if (!res.ok) return healthInternshipsError(res, msg('Failed to download the file'));
  await downloadHealthApprovalDocument(res, filename);
}

export async function apiSeedTunisiaHealthHospitals(): Promise<HealthHospital[]> {
  const res = await fetch(`${HEALTH_STAGES_API}/hospitals/seed-presets`, {
    method: 'POST',
    headers: authHeader(),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to load hospital presets'));
  return (await res.json()).hospitals as HealthHospital[];
}

export interface HealthCapacityRegion {
  region: string;
  authorized: number | null;
  opened: number;
  occupied: number;
  availableSeats: number;
  status: 'missing' | 'within_cap' | 'over_cap';
}
export interface HealthCapacitySummary {
  occupancyCounting: 'accepted_seat';
  authorizedPlaces: number | null;
  authorizedPlacesComplete: boolean;
  openedPlaces: number;
  occupiedSeats: number;
  availableSeats: number;
  assignedStudents: number;
  pendingStudents: number;
  studentsToAssign: null;
  studentsToAssignReason: 'PLACEMENTS_NOT_YEAR_SCOPED';
  seatsMatchAcceptedPlacements: boolean;
  regions: HealthCapacityRegion[];
}
export async function apiGetHealthCapacitySummary(): Promise<HealthCapacitySummary> {
  const res = await fetch(`${HEALTH_STAGES_API}/capacity-summary`, { headers: authHeader() });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to load regional quotas'));
  return (await res.json()).summary as HealthCapacitySummary;
}

export interface HealthAssignmentPreview {
  studentCount: number;
  freeSeats: number;
  eligible: boolean;
  blockers: string[];
  conflicts: string[];
  occupancyCounting: 'accepted_seat';
  informational: boolean;
}
export async function apiPreviewHealthAssignment(input: {
  studentIds: string[];
  hospitalId: string;
  departmentId: string;
  startDate?: string | null;
  endDate?: string | null;
}): Promise<HealthAssignmentPreview> {
  const res = await fetch(`${HEALTH_STAGES_API}/placements/assign-preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save the placement'));
  return (await res.json()).preview as HealthAssignmentPreview;
}
export async function apiAssignManyHealthPlacements(input: {
  requestId: string;
  studentIds: string[];
  hospitalId: string;
  departmentId: string;
  note?: string | null;
  startDate?: string | null;
  endDate?: string | null;
}): Promise<{ placements: HealthPlacement[]; idempotent: boolean }> {
  const res = await fetch(`${HEALTH_STAGES_API}/placements/assign-many`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save the placement'));
  return (await res.json()) as { placements: HealthPlacement[]; idempotent: boolean };
}

export async function apiGetHealthRegionalQuotas(): Promise<HealthRegionalQuota[]> {
  const res = await fetch(`${HEALTH_STAGES_API}/regional-quotas`, { headers: authHeader() });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to load regional quotas'));
  return (await res.json()).regionalQuotas as HealthRegionalQuota[];
}

export async function apiSetHealthRegionalQuota(region: string, maxQuota: number): Promise<void> {
  const res = await fetch(`${HEALTH_STAGES_API}/regional-quotas/${encodeURIComponent(region)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ maxQuota }),
  });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to save regional quota'));
}

export async function apiUpdateStudentHealthClearance(
  studentId: string,
  patch: {
    hasRcInsurance?: boolean;
    rcPolicyNumber?: string | null;
    rcDocUrl?: string | null;
    rcExpiresAt?: string | null;
    hasVaccinationClearance?: boolean;
    medicalFitnessDocUrl?: string | null;
    isVerified?: boolean;
  },
): Promise<void> {
  const res = await fetch(`${HEALTH_STAGES_API}/student-clearance/${encodeURIComponent(studentId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) await healthInternshipsError(res, msg('Failed to save student health clearance'));
}

async function downloadHealthApprovalDocument(res: Response, filename: string): Promise<void> {
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// --- Internships (rebuilt 2026-11-30) ---------------------------------------------
// Hand-mirror of packages/contracts/src/internship.ts (apps/web never imports contracts).

export type StagePeriod = 'summer' | 's1' | 's2' | 'year';
export type StageStatus = 'draft' | 'submitted' | 'returned' | 'validated' | 'completed' | 'rejected' | 'cancelled';
export type StageAction = 'submit' | 'withdraw' | 'validate' | 'return' | 'reject' | 'cancel' | 'complete' | 'reopen';

/** Mirrors STAGE_TRANSITIONS. */
export const STAGE_TRANSITIONS: Record<StageStatus, Partial<Record<StageAction, StageStatus>>> = {
  draft: { submit: 'submitted', validate: 'validated', withdraw: 'cancelled', cancel: 'cancelled' },
  submitted: { validate: 'validated', return: 'returned', reject: 'rejected', withdraw: 'cancelled', cancel: 'cancelled' },
  returned: { submit: 'submitted', withdraw: 'cancelled', cancel: 'cancelled' },
  validated: { complete: 'completed', cancel: 'cancelled' },
  completed: { reopen: 'validated' },
  rejected: {},
  cancelled: {},
};
/** Mirrors STAGE_ACTION_ACTOR. */
export const STAGE_ACTION_ACTOR: Record<StageAction, 'student' | 'staff'> = {
  submit: 'student', withdraw: 'student', validate: 'staff', return: 'staff', reject: 'staff', cancel: 'staff', complete: 'staff', reopen: 'staff',
};
export const STAGE_REASON_REQUIRED: StageAction[] = ['return', 'reject', 'cancel'];
export const STAGE_STUDENT_EDITABLE: StageStatus[] = ['draft', 'returned'];
/** A stage that holds the student's place on the path (mirrors STAGE_LIVE). */
export const STAGE_LIVE: StageStatus[] = ['draft', 'submitted', 'returned', 'validated', 'completed'];

export interface StageType {
  id: string;
  code: string;
  label: string;
  cycle: string | null;
  studyYear: number | null;
  period: StagePeriod | null;
  minMonths: number | null;
  maxMonths: number | null;
  requiresAcademic: boolean;
  hasDefence: boolean;
  active: boolean;
  sortOrder: number;
  usage: number;
}
export type StageTypeInput = Omit<StageType, 'id' | 'usage'>;

export interface StageStanding {
  cycle: string | null;
  studyYear: number | null;
  level: string | null;
  programId: string | null;
  programName: string | null;
}

export interface Stage {
  id: string;
  studentId: string;
  studentName: string | null;
  typeId: string;
  typeCode: string | null;
  typeLabel: string | null;
  requiresAcademic: boolean;
  hasDefence: boolean;
  status: StageStatus;
  company: string;
  companyCity: string | null;
  subject: string;
  startDate: string;
  endDate: string;
  companySupervisor: { name: string; email: string; phone: string | null; jobTitle: string | null } | null;
  academicTeacherId: string | null;
  academicTeacherName: string | null;
  staffNote: string | null;
  agreement: { filename: string; size: number; uploadedAt: string } | null;
  /** The final report, handed in while the internship is validated. */
  report: { filename: string; size: number; uploadedAt: string } | null;
  /** The defence slides (types with a defence), optional. */
  slides: { filename: string; size: number; uploadedAt: string } | null;
  defenceDate: string | null;
  defenceRoom: string | null;
  juryTeacherIds: string[];
  juryNames: string[];
  finalGrade: number | null;
  gradeComment: string | null;
  companyLinkSentAt: string | null;
  companyConfirmedAt: string | null;
  companyGrade: number | null;
  companyComment: string | null;
  companyEvaluatedAt: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StageLogEntry {
  id: string;
  action: string;
  fromStatus: StageStatus | null;
  toStatus: StageStatus | null;
  actorName: string | null;
  reason: string | null;
  createdAt: string;
}

export interface JournalEntry {
  id: string;
  stageId: string;
  weekStart: string;
  body: string;
  notes: Array<{ id: string; authorName: string | null; body: string; createdAt: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface StageStats {
  total: number;
  byStatus: Record<StageStatus, number>;
}

/** The public page of the company supervisor's link. */
export interface StageCompanyView {
  studentName: string | null;
  schoolName: string | null;
  typeLabel: string | null;
  company: string;
  subject: string;
  startDate: string;
  endDate: string;
  supervisorName: string;
  confirmedAt: string | null;
  evaluatedAt: string | null;
  canEvaluate: boolean;
}

/** The server's English message is kept as is; the screens turn known ones into words (explainStageError). */
async function stagesCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/internships${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...authHeader() },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error(translate('Cannot reach the server. Please try again.'));
  }
  if (!res.ok) {
    handleUnauthorized(res);
    const b = (await res.json().catch(() => ({}))) as { message?: string | string[] };
    throw new Error((Array.isArray(b.message) ? b.message[0] : b.message) ?? translate('Something went wrong. Please try again.'));
  }
  return (await res.json()) as T;
}

export const apiListStageTypes = (all = false) => stagesCall<{ types: StageType[] }>('GET', `/types${all ? '?all=1' : ''}`).then((r) => r.types);
export const apiCreateStageType = (input: Partial<StageTypeInput>) => stagesCall<{ type: StageType }>('POST', '/types', input).then((r) => r.type);
export const apiUpdateStageType = (id: string, input: Partial<StageTypeInput>) => stagesCall<{ type: StageType }>('PATCH', `/types/${encodeURIComponent(id)}`, input).then((r) => r.type);
export const apiDeleteStageType = (id: string) => stagesCall<{ ok: true }>('DELETE', `/types/${encodeURIComponent(id)}`);
export const apiApplyStagePreset = (preset: 'tn-university') => stagesCall<{ created: string[]; skipped: string[] }>('POST', '/types/preset', { preset });

/** The companies directory (feedback #718), office only: built from what students write in their internships. */
export type StageCompanyMatch = 'exact' | 'ai' | 'new' | 'office';
export interface StageCompany {
  id: string;
  name: string;
  city: string | null;
  sector: string | null;
  address: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** False until the office has saved or merged it. */
  reviewed: boolean;
  stageCount: number;
  contactCount: number;
  /** Other spellings students used for it. */
  otherNames: string[];
  createdAt: string;
  updatedAt: string;
}
export interface StageCompanyDetail extends StageCompany {
  contacts: Array<{ id: string; name: string; email: string; phone: string | null; jobTitle: string | null }>;
  stages: Array<Stage & { companyMatch: StageCompanyMatch }>;
}
export type StageCompanyInput = Partial<Pick<StageCompany, 'name' | 'city' | 'sector' | 'address' | 'website' | 'phone' | 'email' | 'notes'>>;
export const apiListStageCompanies = (q = '') => stagesCall<{ companies: StageCompany[] }>('GET', `/companies${q ? `?q=${encodeURIComponent(q)}` : ''}`).then((r) => r.companies);
export const apiGetStageCompany = (id: string) => stagesCall<{ company: StageCompanyDetail }>('GET', `/companies/${encodeURIComponent(id)}`).then((r) => r.company);
export const apiUpdateStageCompany = (id: string, input: StageCompanyInput) => stagesCall<{ company: StageCompany }>('PATCH', `/companies/${encodeURIComponent(id)}`, input).then((r) => r.company);
export const apiMergeStageCompany = (id: string, intoId: string) => stagesCall<{ company: StageCompany }>('POST', `/companies/${encodeURIComponent(id)}/merge`, { intoId }).then((r) => r.company);
export const apiDetachStageCompany = (id: string, stageId: string) => stagesCall<{ company: StageCompany }>('POST', `/companies/${encodeURIComponent(id)}/detach`, { stageId }).then((r) => r.company);
export const apiDeleteStageCompany = (id: string) => stagesCall<{ ok: true }>('DELETE', `/companies/${encodeURIComponent(id)}`);

/** The student's own space: where they stand, the open types, their internships (every year). */
export const apiMyStages = () => stagesCall<{ standing: StageStanding; types: StageType[]; stages: Stage[] }>('GET', '/me');
/** Staff: the browsed year, filtered. A teacher / student / parent: their own. */
export function apiListStages(filter: { status?: StageStatus | ''; typeId?: string; studentId?: string } = {}): Promise<Stage[]> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v) qs.set(k, String(v));
  return stagesCall<{ stages: Stage[] }>('GET', qs.size ? `?${qs}` : '').then((r) => r.stages);
}
/** Teachers a student may name as academic supervisor (id + name only). */
export const apiStageTeachers = () => stagesCall<{ teachers: Array<{ id: string; name: string }> }>('GET', '/teachers').then((r) => r.teachers);
export const apiStageStats = () => stagesCall<StageStats>('GET', '/stats');
/** The office notifies the chosen students: in-app now, an e-mail each sent right after (feedback #693). */
export interface StageAnnounceResult { notified: number; emailing: number; withoutEmail: number; unknown: number }
export const apiStageAnnounce = (input: { studentIds: string[]; title: string; message: string }) =>
  stagesCall<StageAnnounceResult>('POST', '/announce', input);
export const apiGetStage = (id: string) => stagesCall<{ stage: Stage }>('GET', `/${encodeURIComponent(id)}`).then((r) => r.stage);
export const apiStageLog = (id: string) => stagesCall<{ log: StageLogEntry[] }>('GET', `/${encodeURIComponent(id)}/log`).then((r) => r.log);

export interface StageInput {
  typeId: string;
  studentId?: string;
  company: string;
  companyCity?: string | null;
  subject: string;
  startDate: string;
  endDate: string;
}
export const apiCreateStage = (input: StageInput) => stagesCall<{ stage: Stage }>('POST', '', input).then((r) => r.stage);
export const apiUpdateStage = (id: string, input: Partial<StageInput>) => stagesCall<{ stage: Stage }>('PATCH', `/${encodeURIComponent(id)}`, input).then((r) => r.stage);
export const apiSetStageSupervisors = (id: string, input: { companySupervisor: { name: string; email: string; phone?: string; jobTitle?: string }; academicTeacherId?: string | null }) =>
  stagesCall<{ stage: Stage }>('PUT', `/${encodeURIComponent(id)}/supervisors`, input).then((r) => r.stage);
export const apiUploadStageAgreement = (id: string, filename: string, base64: string) =>
  stagesCall<{ stage: Stage }>('POST', `/${encodeURIComponent(id)}/agreement`, { filename, base64 }).then((r) => r.stage);
export const apiStageAction = (id: string, action: StageAction, reason?: string) =>
  stagesCall<{ stage: Stage }>('POST', `/${encodeURIComponent(id)}/actions`, { action, ...(reason ? { reason } : {}) }).then((r) => r.stage);
export const apiSetStageDefence = (id: string, input: { defenceDate?: string | null; defenceRoom?: string | null; juryTeacherIds?: string[]; finalGrade?: number | null; gradeComment?: string | null }) =>
  stagesCall<{ stage: Stage }>('PUT', `/${encodeURIComponent(id)}/defence`, input).then((r) => r.stage);
/** E-mails the company supervisor their link; when no mail could be sent the URL comes back to copy. */
export const apiSendStageCompanyLink = (id: string) => stagesCall<{ sent: boolean; url?: string }>('POST', `/${encodeURIComponent(id)}/company-link`);

export interface StarterFile {
  id: string;
  title: string;
  filename: string;
  mime: string;
  size: number;
  createdAt: string;
}

/** Documents the office offers every student at the start of an internship. */
export const apiListStarterFiles = () => stagesCall<{ files: StarterFile[] }>('GET', '/starter-files').then((r) => r.files ?? []);
export const apiUploadStarterFile = (input: { title: string; filename: string; base64: string }) =>
  stagesCall<{ file: StarterFile }>('POST', '/starter-files', input).then((r) => r.file);
export const apiDeleteStarterFile = (id: string) => stagesCall<{ deleted: boolean }>('DELETE', `/starter-files/${encodeURIComponent(id)}`);
export async function apiOpenStarterFile(id: string): Promise<void> {
  const res = await fetch(`${BASE}/internships/starter-files/${encodeURIComponent(id)}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load file'));
  }
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The agreement, opened in a new tab (fetched with the session, never a bare link). */
export async function apiOpenStageAgreement(id: string): Promise<void> {
  const res = await fetch(`${BASE}/internships/${encodeURIComponent(id)}/agreement`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load file'));
  }
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The final deliverables (mirrors the gateway's `:id/files/:kind`): the report, the defence slides. */
export type StageDeliverable = 'report' | 'slides';
export const apiUploadStageFile = (id: string, kind: StageDeliverable, filename: string, base64: string) =>
  stagesCall<{ stage: Stage }>('POST', `/${encodeURIComponent(id)}/files/${kind}`, { filename, base64 }).then((r) => r.stage);
export async function apiOpenStageFile(id: string, kind: StageDeliverable): Promise<void> {
  const res = await fetch(`${BASE}/internships/${encodeURIComponent(id)}/files/${kind}`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error(translate('Failed to load file'));
  }
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const apiStageJournal = (id: string) => stagesCall<{ entries: JournalEntry[] }>('GET', `/${encodeURIComponent(id)}/journal`).then((r) => r.entries);
export const apiAddJournalEntry = (id: string, input: { weekStart: string; body: string }) =>
  stagesCall<{ entries: JournalEntry[] }>('POST', `/${encodeURIComponent(id)}/journal`, input).then((r) => r.entries);
export const apiUpdateJournalEntry = (id: string, entryId: string, input: { weekStart?: string; body?: string }) =>
  stagesCall<{ entries: JournalEntry[] }>('PATCH', `/${encodeURIComponent(id)}/journal/${encodeURIComponent(entryId)}`, input).then((r) => r.entries);
export const apiDeleteJournalEntry = (id: string, entryId: string) =>
  stagesCall<{ entries: JournalEntry[] }>('DELETE', `/${encodeURIComponent(id)}/journal/${encodeURIComponent(entryId)}`).then((r) => r.entries);
export const apiAddJournalNote = (id: string, entryId: string, body: string) =>
  stagesCall<{ entries: JournalEntry[] }>('POST', `/${encodeURIComponent(id)}/journal/${encodeURIComponent(entryId)}/notes`, { body }).then((r) => r.entries);

// The company supervisor's page: no session on purpose — the link IS the credential.
async function companyLinkCall<T>(method: string, token: string, suffix = '', body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/internships/company/${encodeURIComponent(token)}${suffix}`, {
    method,
    credentials: 'omit',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...tenantHeader() },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) return publicError(res, msg('This link is not valid or has expired.'));
  return (await res.json()) as T;
}
export const apiStageCompanyView = (token: string) => companyLinkCall<{ view: StageCompanyView }>('GET', token).then((r) => r.view);
export const apiStageCompanyConfirm = (token: string) => companyLinkCall<{ ok: true }>('POST', token, '/confirm', {});
export const apiStageCompanyEvaluate = (token: string, input: { grade: number; comment: string }) => companyLinkCall<{ ok: true }>('POST', token, '/evaluate', input);

/** Portal: a teacher's supervised internships (`/portal/teacher/internships`). */
export const apiMyInternships = (scope: 'teacher' | 'student') => portalGet<{ internships: Stage[] }>(`/portal/${scope}/internships`).then((r) => r.internships);

// --- Documents ------------------------------------------------------------------

export type DocumentRequestStatus = 'requested' | 'ready' | 'delivered' | 'rejected';
/** Hand-mirrors DOCUMENT_PDF_KINDS in packages/contracts (apps/web never imports contracts). */
export type DocumentPdfKind = 'enrollment-certificate' | 'success-attestation' | 'transcript' | 'payment-receipt' | 'payment-certificate' | 'invoice' | 'teacher-payslip' | 'attendance-report' | 'student-card';
/** All generated PDFs, including class-wide, timetable, and internship outputs. */
export const GENERATED_DOCUMENT_TEMPLATE_KINDS = [
  'enrollment-certificate',
  'success-attestation',
  'transcript',
  'payment-receipt',
  'payment-certificate',
  'invoice',
  'teacher-payslip',
  'attendance-report',
  'student-card',
  'payment-sheet',
  'student-invoice',
  'grade-report',
  'class-grade-sheet',
  'exam-convocation',
  'module-sheet',
  'course-sheet',
  'deliberation-pv',
  'deliberation-laureat',
  'deliberation-rattrapage',
  'deliberation-emargement',
  'timetable',
  'internship-convention',
  'internship-demande',
  'internship-attestation-assurance',
  'internship-livret',
  'internship-journal',
  'internship-fiche-evaluation',
  'internship-autorisation-pfe',
  'internship-charte',
  'internship-cahier-charges',
] as const;
export type GeneratedDocumentTemplateKind = (typeof GENERATED_DOCUMENT_TEMPLATE_KINDS)[number];
/** Hand-mirrors FINANCE_TEMPLATE_KINDS — the requestable kinds covered by the Finances page picker. */
export const FINANCE_TEMPLATE_KINDS: DocumentPdfKind[] = ['payment-receipt', 'payment-certificate', 'invoice', 'teacher-payslip'];
/**
 * The jury printables. Deliberately NOT part of `DocumentPdfKind`: that union is
 * what an Admin can attach to a student-requestable document TYPE, and these are
 * class-wide sheets listing every student's marks. Putting them in the same
 * union would offer "Procès-verbal" in the student document-request catalogue.
 */
export type DeliberationPdfKind = 'deliberation-pv' | 'deliberation-emargement' | 'deliberation-laureat' | 'deliberation-rattrapage';
export const DOCUMENT_TEMPLATE_CATEGORIES = ['payment', 'certificate', 'internship', 'attendance', 'enrollment'] as const;
export type DocumentTemplateCategory = (typeof DOCUMENT_TEMPLATE_CATEGORIES)[number];
export type DocumentTemplateBlockType = 'paragraph' | 'heading' | 'bullet';
export interface DocumentTemplateBlock {
  type: DocumentTemplateBlockType;
  text: string;
}
export interface DocumentTemplateContentV1 {
  version: 1;
  blocks: DocumentTemplateBlock[];
}
export interface DocumentTemplateContentV2 {
  version: 2;
  html: string;
}
export type DocumentTemplateContent = DocumentTemplateContentV1 | DocumentTemplateContentV2;
export interface DocumentType {
  id: string;
  name: string;
  description: string | null;
  requiresSignature: boolean;
  pdfKind: DocumentPdfKind | null;
  category: DocumentTemplateCategory | null;
  isActive: boolean;
  createdAt: string;
  templateFilename: string | null;
  templateMimeType: string | null;
  templateSizeBytes: number;
  templateUploadedAt: string | null;
  /** `{token}` names (docx) or AcroForm field names (pdf) found at upload time — empty when the file has neither. */
  placeholders: string[];
  fileType: 'docx' | 'pdf' | null;
  editorTemplate: DocumentTemplateContent | null;
  /** Whether this type is the chosen template for its pdf_kind on the Finances page, when more than one type shares that kind. */
  isDefaultForFinance: boolean;
  /** Which template a request for this type renders with (null for a manual type). */
  requestTemplate?: { source: DocumentTemplateSource; name: string | null } | null;
}
/** Hand-mirror of contracts DOCUMENT_TEMPLATE_SOURCES — also the `X-Document-Template` response header. */
export type DocumentTemplateSource =
  | 'requested-type-editor'
  | 'requested-type-file'
  | 'generated-kind'
  | 'kind-type-editor'
  | 'kind-type-file'
  | 'builtin';
export type RequestFieldAiStatus = 'pending' | 'accepted' | 'edited' | 'rejected';
/** Hand-mirror of contracts RequestFieldResponse. */
export interface RequestField {
  placeholder: string;
  autoValue: string | null;
  resolved: boolean;
  manual: { value: string; by: string | null; byUserId: string | null; at: string | null } | null;
  ai: {
    value: string;
    confidence: number | null;
    reason: string | null;
    model: string | null;
    status: RequestFieldAiStatus;
    suggestedBy: string | null;
    suggestedAt: string | null;
    decidedBy: string | null;
    decidedAt: string | null;
  } | null;
  effective: string | null;
  source: 'manual' | 'ai' | 'auto' | null;
}
export interface RequestFields {
  template: { source: DocumentTemplateSource; name: string | null; filename: string | null };
  fields: RequestField[];
  editable: boolean;
  ai: { enabled: boolean; available: boolean };
  /** Present after a suggestion run: the placeholders that received a new suggestion. */
  stored?: string[];
}
export interface GeneratedDocumentTemplate {
  kind: GeneratedDocumentTemplateKind;
  filename: string;
  mimeType: string | null;
  sizeBytes: number;
  uploadedAt: string;
  placeholders: string[];
  fileType: 'docx' | 'pdf';
  /** Listed for a year: that year's own template, or the school-wide one it falls back to (feedback #694). */
  scope?: 'year' | 'school';
}
export interface GeneratedDocumentTemplateCatalogEntry {
  kind: GeneratedDocumentTemplateKind;
  template: GeneratedDocumentTemplate | null;
  legacyType: Pick<DocumentType, 'id' | 'name' | 'templateFilename' | 'placeholders' | 'fileType'> | null;
}
export interface DocumentRequest {
  id: string;
  studentId: string;
  studentName: string | null;
  studentEmail?: string | null;
  typeId: string;
  typeName: string;
  pdfKind: DocumentPdfKind | null;
  status: DocumentRequestStatus;
  notes: string | null;
  requiresSignature: boolean;
  signedBy: string | null;
  signedAt: string | null;
  editedDocumentFilename: string | null;
  /** Created by staff "Generate & send", not asked for by the student. */
  sentBySchool?: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  childName?: string; // parent-portal view only
}

async function documentError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiListDocumentTypes(): Promise<DocumentType[]> {
  const res = await fetch(`${BASE}/documents/types`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load document types'));
  return (await res.json()).types as DocumentType[];
}
export async function apiGetDocumentEditorPlaceholders(kind: DocumentPdfKind): Promise<string[]> {
  const res = await fetch(`${BASE}/documents/editor-placeholders/${encodeURIComponent(kind)}`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load document placeholders'));
  return (await res.json()).placeholders as string[];
}
export async function apiCreateDocumentType(input: { name: string; description?: string; requiresSignature?: boolean; pdfKind?: DocumentPdfKind; category?: DocumentTemplateCategory; isActive?: boolean; editorTemplate?: DocumentTemplateContent | null }): Promise<DocumentType> {
  const res = await fetch(`${BASE}/documents/types`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return documentError(res, msg('Failed to create document type'));
  return (await res.json()).type as DocumentType;
}
export async function apiUpdateDocumentType(id: string, patch: { name?: string; description?: string | null; requiresSignature?: boolean; pdfKind?: DocumentPdfKind | null; category?: DocumentTemplateCategory | null; isActive?: boolean; editorTemplate?: DocumentTemplateContent | null }): Promise<DocumentType> {
  const res = await fetch(`${BASE}/documents/types/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(patch) });
  if (!res.ok) return documentError(res, msg('Failed to update document type'));
  return (await res.json()).type as DocumentType;
}
export async function apiDeleteDocumentType(id: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/types/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to delete document type'));
}
/** Choose (or clear) this type as the one used for its pdf_kind whenever several types share it — the Finances page picker. */
export async function apiSetDocumentTypeFinanceDefault(id: string, value: boolean): Promise<DocumentType> {
  const res = await fetch(`${BASE}/documents/types/${id}/finance-default`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ value }) });
  if (!res.ok) return documentError(res, msg('Failed to set the finance template default'));
  return (await res.json()).type as DocumentType;
}
/** Upload/replace a document type's own template file (e.g. a custom "attestation" letterhead). Store-and-attach only. */
export async function apiUploadDocumentTypeTemplate(id: string, input: { originalName: string; mimeType?: string; dataBase64: string }): Promise<DocumentType> {
  const res = await fetch(`${BASE}/documents/types/${id}/template`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return documentError(res, msg('Failed to upload the template'));
  return (await res.json()).type as DocumentType;
}
export async function apiDownloadDocumentTypeTemplate(id: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/types/${id}/template`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to download the template'));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export async function apiDeleteDocumentTypeTemplate(id: string): Promise<DocumentType> {
  const res = await fetch(`${BASE}/documents/types/${id}/template`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to remove the template'));
  return (await res.json()).type as DocumentType;
}
/** `?yearId=` for the generated-template routes: a year's own templates, or none = school-wide (feedback #694). */
const templateYearQuery = (yearId?: string) => (yearId ? `?yearId=${encodeURIComponent(yearId)}` : '');
export async function apiListGeneratedDocumentTemplates(yearId?: string): Promise<GeneratedDocumentTemplateCatalogEntry[]> {
  const res = await fetch(`${BASE}/documents/generated-templates${templateYearQuery(yearId)}`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load generated document templates'));
  return (await res.json()).templates as GeneratedDocumentTemplateCatalogEntry[];
}
export async function apiUploadGeneratedDocumentTemplate(
  kind: GeneratedDocumentTemplateKind,
  input: { originalName: string; mimeType?: string; dataBase64: string },
  yearId?: string,
): Promise<void> {
  const res = await fetch(`${BASE}/documents/generated-templates/${kind}${templateYearQuery(yearId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) await documentError(res, msg('Failed to upload the template'));
}
export async function apiDeleteGeneratedDocumentTemplate(kind: GeneratedDocumentTemplateKind, yearId?: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/generated-templates/${kind}${templateYearQuery(yearId)}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to remove the template'));
}
/** Copy one academic year's own templates into another; the target's own are kept unless `overwrite`. */
export async function apiCopyGeneratedDocumentTemplates(input: { fromYearId: string; toYearId: string; overwrite: boolean }): Promise<{ copied: number; skipped: number }> {
  const res = await fetch(`${BASE}/documents/generated-templates/copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return documentError(res, msg('Failed to copy the templates'));
  return res.json();
}
export async function apiDownloadGeneratedDocumentTemplate(kind: GeneratedDocumentTemplateKind, filename: string, yearId?: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/generated-templates/${kind}/file${templateYearQuery(yearId)}`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to download the template'));
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** Render the template with sample data (each placeholder filled with its own bracketed name) — never real student data. Opens the PDF in a new tab. */
export async function apiPreviewDocumentTypeTemplate(id: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/types/${id}/preview`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to render the preview'));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export async function apiListDocumentRequests(filters?: { status?: DocumentRequestStatus; studentId?: string }): Promise<DocumentRequest[]> {
  const params = new URLSearchParams();
  if (filters?.status) params.set('status', filters.status);
  if (filters?.studentId) params.set('studentId', filters.studentId);
  const qs = params.toString();
  const res = await fetch(`${BASE}/documents/requests${qs ? `?${qs}` : ''}`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load document requests'));
  return (await res.json()).requests as DocumentRequest[];
}
export async function apiRequestDocument(input: { studentId: string; typeId: string; notes?: string }): Promise<DocumentRequest> {
  const res = await fetch(`${BASE}/documents/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return documentError(res, msg('Failed to create document request'));
  return (await res.json()).request as DocumentRequest;
}
export async function apiUpdateDocumentRequestStatus(id: string, status: DocumentRequestStatus): Promise<DocumentRequest> {
  const res = await fetch(`${BASE}/documents/requests/${id}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ status }) });
  if (!res.ok) return documentError(res, msg('Failed to update status'));
  return (await res.json()).request as DocumentRequest;
}
export async function apiUploadEditedDocumentRequestPdf(
  id: string,
  input: { filename: string; dataBase64: string },
): Promise<DocumentRequest> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(id)}/edited-pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return documentError(res, msg('Failed to upload the edited PDF'));
  return (await res.json()).request as DocumentRequest;
}
export async function apiDownloadEditedDocumentRequestPdf(id: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(id)}/edited-pdf`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to download the edited PDF'));
  const filename = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? `document-request-${id}.pdf`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
/** GET /documents/requests/archive — the delivered/rejected requests an Admin archived. */
export async function apiListArchivedDocumentRequests(): Promise<DocumentRequest[]> {
  const res = await fetch(`${BASE}/documents/requests/archive`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load the archive'));
  return (await res.json()).requests as DocumentRequest[];
}
/** POST /documents/requests/:id/archive — move a delivered/rejected request to the archive. */
export async function apiArchiveDocumentRequest(id: string): Promise<DocumentRequest> {
  const res = await fetch(`${BASE}/documents/requests/${id}/archive`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to archive the request'));
  return (await res.json()).request as DocumentRequest;
}
/** POST /documents/requests/:id/restore — bring an archived request back to the active ledger. */
export async function apiRestoreDocumentRequest(id: string): Promise<DocumentRequest> {
  const res = await fetch(`${BASE}/documents/requests/${id}/restore`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to restore the request'));
  return (await res.json()).request as DocumentRequest;
}

// --- Student file storage (photo, CIN/passport, BAC certificate, ...) --------

export const STUDENT_DOCUMENT_CATEGORIES = ['photo', 'cin', 'bac_certificate', 'transcript', 'certificate', 'visa', 'other'] as const;
export type StudentDocumentCategory = (typeof STUDENT_DOCUMENT_CATEGORIES)[number];

export interface StudentDocument {
  id: string;
  studentId: string;
  category: StudentDocumentCategory;
  originalName: string;
  mimeType: string | null;
  sizeBytes: number;
  createdAt: string;
}

/** GET /documents/student/:studentId/files — metadata for every file (no bytes). */
export async function apiListStudentDocuments(studentId: string): Promise<StudentDocument[]> {
  const res = await fetch(`${BASE}/documents/student/${encodeURIComponent(studentId)}/files`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load the student files'));
  return (await res.json()).documents as StudentDocument[];
}

/** POST /documents/student/:studentId/files — upload a file (base64 over the wire). */
export async function apiUploadStudentDocument(
  studentId: string,
  input: { category: StudentDocumentCategory; originalName: string; mimeType?: string; dataBase64: string },
): Promise<StudentDocument> {
  const res = await fetch(`${BASE}/documents/student/${encodeURIComponent(studentId)}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return documentError(res, msg('Failed to upload the file'));
  return (await res.json()).document as StudentDocument;
}

/** GET /documents/student/files/:id — download (auth-fetch then object-URL). */
export async function apiDownloadStudentDocument(id: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/student/files/${id}`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to download the file'));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** DELETE /documents/student/files/:id — remove a stored file (Admin/Manager). */
export async function apiDeleteStudentDocument(id: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/student/files/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to delete the file'));
}
/**
 * Show a server-rendered PDF in a pop-up (fetches with auth, then object-URL).
 * Accepts the document-catalogue kinds, the jury printables, the finance
 * printables (student invoice + teacher payslip), and the additional printables
 * (exam convocation, class grade sheet, module sheet). The latter three are NOT
 * in `DocumentPdfKind` on purpose: a convocation needs an exam+student, a class
 * grade sheet is a class-wide document, and a module sheet is curriculum data.
 */
/** `invoice` renders ONE charge; `student-invoice` renders the multi-line invoice entity. */
export type FinancePdfKind = 'invoice' | 'student-invoice' | 'teacher-payslip' | 'payment-sheet';
export type AdditionalPdfKind = 'exam-convocation' | 'class-grade-sheet' | 'module-sheet' | 'course-sheet';
export function apiOpenDocumentPdf(
  kind: DocumentPdfKind | DeliberationPdfKind | FinancePdfKind | AdditionalPdfKind,
  params: { studentId?: string; paymentId?: string; invoiceId?: string; transcriptId?: string; classId?: string; examId?: string; moduleId?: string; courseId?: string; academicYearId?: string; studyYear?: string; semester?: string; session?: string },
): Promise<void> {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
  const path = `${kind}?${qs}`;
  // A PDF can take 10+ s: a repeated click joins the pending request instead of opening a second preview (feedback #763).
  let pending = pendingDocumentPdfs.get(path);
  if (!pending) {
    pending = openDocumentPdf(kind, path).finally(() => pendingDocumentPdfs.delete(path));
    pendingDocumentPdfs.set(path, pending);
  }
  return pending;
}
const pendingDocumentPdfs = new Map<string, Promise<void>>();

async function openDocumentPdf(kind: string, path: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/pdf/${path}`, { headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to generate the PDF'));
  const url = URL.createObjectURL(await res.blob());
  const filename = `${kind}.pdf`;
  // A pop-up over the current page (PdfPreviewHost), not a new tab: nothing to pre-open inside the
  // click, so a PV that renders for 10+ s cannot be popup-blocked either (feedback #560, #567).
  if (showPdfPreview({ url, filename })) return;
  // No dialog host on this surface: save the file instead of doing nothing.
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Every jury document of a class in one PDF (feedback #713): grade sheet, PV, émargement, lauréats,
 * rattrapage, opened in the same preview as a single print. Answers the documents the server had to
 * leave out (an émargement with no seating plan yet…) with its reason, so the page can say so.
 */
export async function apiOpenClassDocumentsBundle(params: { classId: string; studyYear?: string; session?: string }): Promise<Array<{ kind: string; reason: string }>> {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
  const res = await fetch(`${BASE}/documents/pdf-bundle/class?${qs}`, { headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to generate the PDF'));
  let skipped: Array<{ kind: string; reason: string }> = [];
  try {
    const raw = res.headers.get('X-Document-Skipped');
    const parsed = raw ? JSON.parse(decodeURIComponent(raw)) : [];
    if (Array.isArray(parsed)) skipped = parsed.filter((x) => x && typeof x.kind === 'string').map((x) => ({ kind: String(x.kind), reason: String(x.reason ?? '') }));
  } catch {
    skipped = [];
  }
  const url = URL.createObjectURL(await res.blob());
  const filename = 'documents-classe.pdf';
  if (!showPdfPreview({ url, filename })) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return skipped;
}

/**
 * Show the server PDF of a transcript ONLY when the school's own template rendered it
 * (`X-Document-Source: template`). `false` = no template in force: the caller keeps its own
 * printable layout (feedback #696 — the Transcripts page printed its browser layout even when
 * a « Relevé de notes » template was uploaded in Documents). A template that fails throws.
 */
export async function apiOpenTemplatedTranscriptPdf(transcript: { id: string; studentId: string }, session: ReleveSession = 'principale'): Promise<boolean> {
  // Transcripts are not saved: a generated one has no id, and the server computes it from the student's current marks.
  const qs = transcript.id ? new URLSearchParams({ transcriptId: transcript.id }) : new URLSearchParams({ studentId: transcript.studentId });
  qs.set('session', session);
  const res = await fetch(`${BASE}/documents/pdf/transcript?${qs}`, { headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to generate the PDF'));
  if (res.headers.get('X-Document-Source') !== 'template') return false;
  const url = URL.createObjectURL(await res.blob());
  const filename = 'transcript.pdf';
  if (showPdfPreview({ url, filename })) return true;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** GET /documents/pdf/:kind/fields — the placeholders of the template a student document prints from (staff). */
export interface PdfTemplateFields {
  template: { source: string; name: string | null; filename: string | null };
  /** `locked`: empty by rule (a relevé's resit field when the student did not pass the resit) — shown read-only, a typed value is refused. */
  fields: Array<{ placeholder: string; autoValue: string | null; locked?: boolean }>;
  /** AI suggestions: the school's switch, and whether the plan and platform provide AI. */
  ai?: { enabled: boolean; available: boolean };
}
/** `transcriptId` (kind `transcript` only) picks a transcript saved by an older version; without it the transcript is computed from the current marks. */
export type ReleveSession = 'principale' | 'rattrapage';
export async function apiGetPdfTemplateFields(kind: DocumentPdfKind, studentId: string, transcriptId?: string, session?: ReleveSession): Promise<PdfTemplateFields> {
  const qs = new URLSearchParams({ studentId, ...(transcriptId ? { transcriptId } : {}), ...(session ? { session } : {}) });
  const res = await fetch(`${BASE}/documents/pdf/${kind}/fields?${qs}`, { headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to load the template placeholders'));
  return (await res.json()) as PdfTemplateFields;
}

/** POST /documents/pdf/:kind/fields/suggest — AI values for the placeholders the platform does not fill (not stored). */
export interface PdfFieldSuggestion { placeholder: string; value: string; confidence: number; reason: string }
export async function apiSuggestPdfTemplateFields(kind: DocumentPdfKind, studentId: string, transcriptId?: string, session?: ReleveSession): Promise<PdfFieldSuggestion[]> {
  const res = await fetch(`${BASE}/documents/pdf/${kind}/fields/suggest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ studentId, ...(transcriptId ? { transcriptId } : {}), ...(session ? { session } : {}) }),
  });
  if (!res.ok) await documentError(res, msg('Failed to get AI suggestions'));
  return ((await res.json()).suggestions ?? []) as PdfFieldSuggestion[];
}

/** POST /documents/pdf/:kind — print a student document with typed placeholder values (not stored). */
export async function apiOpenDocumentPdfWithValues(kind: DocumentPdfKind, studentId: string, values: Record<string, string>, transcriptId?: string, session?: ReleveSession): Promise<void> {
  const res = await fetch(`${BASE}/documents/pdf/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ studentId, values, ...(transcriptId ? { transcriptId } : {}), ...(session ? { session } : {}) }),
  });
  if (!res.ok) await documentError(res, msg('Failed to generate the PDF'));
  const url = URL.createObjectURL(await res.blob());
  const filename = `${kind}.pdf`;
  if (showPdfPreview({ url, filename })) return;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Download (not open-in-tab) a server-rendered PDF, forcing a file save via a
 * synthesized `<a download>` click. Batch generation (Documents administratifs)
 * loops this per selected student — `window.open` in a loop gets popup-blocked
 * after the first call since only the first isn't inside an async gap, but a
 * synthesized download click is not.
 */
export async function apiDownloadDocumentPdf(
  kind: DocumentPdfKind | DeliberationPdfKind | FinancePdfKind | AdditionalPdfKind,
  params: { studentId?: string; paymentId?: string; invoiceId?: string; transcriptId?: string; classId?: string; examId?: string; moduleId?: string; courseId?: string; academicYearId?: string; studyYear?: string; semester?: string },
  filename: string,
): Promise<void> {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
  const res = await fetch(`${BASE}/documents/pdf/${kind}?${qs}`, { headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to generate the PDF'));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Download the generated PDF attached to a ready document request. */
export async function apiDownloadDocumentRequestPdf(requestId: string): Promise<void> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(requestId)}/download`, { headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to generate the PDF'));
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `document-request-${requestId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// --- per-request placeholder values (staff) ----------------------------------
/** GET /documents/requests/:id/fields — the template a request renders with and each placeholder's value sources. */
export async function apiGetRequestFields(requestId: string): Promise<RequestFields> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(requestId)}/fields`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load the placeholders'));
  return (await res.json()) as RequestFields;
}
/** PUT /documents/requests/:id/fields — the placeholder travels in the body (names may contain `/`); `value: null` clears. */
export async function apiSetRequestField(requestId: string, placeholder: string, value: string | null): Promise<RequestFields> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(requestId)}/fields`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ placeholder, value }),
  });
  if (!res.ok) return documentError(res, msg('Failed to save the value'));
  return (await res.json()) as RequestFields;
}
/** POST /documents/requests/:id/fields/decision — accept / reject an AI suggestion, or replace it with an edited value. */
export async function apiDecideRequestField(requestId: string, placeholder: string, decision: 'accept' | 'reject' | 'edit', value?: string): Promise<RequestFields> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(requestId)}/fields/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ placeholder, decision, ...(value !== undefined ? { value } : {}) }),
  });
  if (!res.ok) return documentError(res, msg('Failed to save the decision'));
  return (await res.json()) as RequestFields;
}
/** POST /documents/requests/:id/fields/suggest — AI suggestions, stored as pending until staff review them. */
export async function apiSuggestRequestFields(requestId: string): Promise<RequestFields> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(requestId)}/fields/suggest`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to get AI suggestions'));
  return (await res.json()) as RequestFields;
}
/** GET /documents/requests/:id/preview — the request's document with its values; returns which template produced it. */
export async function apiPreviewDocumentRequest(requestId: string, allowBlank = false): Promise<DocumentTemplateSource | null> {
  const res = await fetch(`${BASE}/documents/requests/${encodeURIComponent(requestId)}/preview${allowBlank ? '?allowBlank=true' : ''}`, { headers: authHeader() });
  if (!res.ok) await documentError(res, msg('Failed to generate the PDF'));
  const source = (res.headers.get('X-Document-Template') as DocumentTemplateSource | null) ?? null;
  const url = URL.createObjectURL(await res.blob());
  const filename = `document-request-${requestId}.pdf`;
  if (!showPdfPreview({ url, filename })) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return source;
}
export interface AiFillSetting { enabled: boolean; available: boolean; updatedBy: string | null; updatedAt: string | null }
/** GET /documents/settings/ai-fill — the school's AI fill switch (off by default) and whether AI is available at all. */
export async function apiGetAiFillSetting(): Promise<AiFillSetting> {
  const res = await fetch(`${BASE}/documents/settings/ai-fill`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load the AI setting'));
  return (await res.json()) as AiFillSetting;
}
/** PUT /documents/settings/ai-fill — Admin only. */
export async function apiSetAiFillSetting(enabled: boolean): Promise<AiFillSetting> {
  const res = await fetch(`${BASE}/documents/settings/ai-fill`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) return documentError(res, msg('Failed to save the AI setting'));
  return (await res.json()) as AiFillSetting;
}

/** POST /documents/requests/send — generate/ready a request and optionally send it as a message. */
export async function apiGenerateAndSendDocument(input: {
  studentId: string;
  typeId: string;
  sendMessage?: boolean;
  subject?: string;
  message?: string;
}): Promise<{ request: DocumentRequest; message: Message | null }> {
  const res = await fetch(`${BASE}/documents/requests/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return documentError(res, msg('Failed to send the document'));
  return (await res.json()) as { request: DocumentRequest; message: Message | null };
}

/** GET /messages/:id/attachments/:index — download an inline or document-ref attachment. */
export async function apiDownloadMessageAttachment(messageId: string, index: number, filename: string): Promise<void> {
  const res = await fetch(`${BASE}/messages/${encodeURIComponent(messageId)}/attachments/${index}`, { headers: authHeader() });
  if (!res.ok) return messageError(res, msg('Failed to download the attachment'));
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'attachment';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Portal views
export async function apiStudentMyDocuments(): Promise<DocumentRequest[]> {
  const res = await fetch(`${BASE}/portal/student/documents`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load your documents'));
  return (await res.json()).requests as DocumentRequest[];
}
export async function apiStudentRequestDocument(typeId: string, notes?: string): Promise<DocumentRequest> {
  const res = await fetch(`${BASE}/portal/student/documents`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ typeId, notes }) });
  if (!res.ok) return documentError(res, msg('Failed to request the document'));
  return (await res.json()).request as DocumentRequest;
}
export async function apiParentDocuments(): Promise<DocumentRequest[]> {
  const res = await fetch(`${BASE}/portal/parent/documents`, { headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to load documents'));
  return (await res.json()).requests as DocumentRequest[];
}
export async function apiParentSignDocument(id: string): Promise<DocumentRequest> {
  const res = await fetch(`${BASE}/portal/parent/documents/${id}/sign`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return documentError(res, msg('Failed to sign the document'));
  return (await res.json()).request as DocumentRequest;
}

// --- Teacher sessions + teacher attendance ------------------------------------

export type TeacherSessionStatus = 'planned' | 'in-progress' | 'completed' | 'cancelled';
export type TeacherSessionType = 'course' | 'td' | 'tp' | 'exam' | 'other';
export type TeacherAttendanceStatus = 'present' | 'absent' | 'late' | 'justified';
export interface TeacherSession {
  id: string;
  teacherId: string;
  teacherName: string | null;
  classId: string | null;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  date: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  sessionType: TeacherSessionType;
  status: TeacherSessionStatus;
  actualHours: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface TeacherAttendanceRecord {
  id: string;
  teacherId: string;
  teacherName: string | null;
  date: string;
  status: TeacherAttendanceStatus;
  justification: string | null;
  classId: string | null;
  className: string | null;
  replacementTeacherId: string | null;
  replacementTeacherName: string | null;
  createdAt: string;
  updatedAt: string;
}

async function teacherSessionError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiListTeacherSessions(filters?: { teacherId?: string; from?: string; to?: string; status?: TeacherSessionStatus }): Promise<TeacherSession[]> {
  const params = new URLSearchParams(Object.entries(filters ?? {}).filter(([, v]) => v) as [string, string][]);
  const qs = params.toString();
  const res = await fetch(`${BASE}/teacher-sessions${qs ? `?${qs}` : ''}`, { headers: authHeader() });
  if (!res.ok) return teacherSessionError(res, msg('Failed to load sessions'));
  return (await res.json()).sessions as TeacherSession[];
}
export async function apiCreateTeacherSession(input: { teacherId: string; classId?: string; courseId?: string; date: string; plannedStart?: string; plannedEnd?: string; sessionType?: TeacherSessionType; notes?: string }): Promise<TeacherSession> {
  const res = await fetch(`${BASE}/teacher-sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return teacherSessionError(res, msg('Failed to create session'));
  return (await res.json()).session as TeacherSession;
}
const SESSION_ACTION_ERROR: Record<'start' | 'end' | 'cancel', TranslationKey> = {
  start: msg('Failed to start session'),
  end: msg('Failed to end session'),
  cancel: msg('Failed to cancel session'),
};
export async function apiSessionAction(id: string, action: 'start' | 'end' | 'cancel'): Promise<TeacherSession> {
  const res = await fetch(`${BASE}/teacher-sessions/${id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: '{}' });
  if (!res.ok) return teacherSessionError(res, SESSION_ACTION_ERROR[action]);
  return (await res.json()).session as TeacherSession;
}
export async function apiDeleteTeacherSession(id: string): Promise<void> {
  const res = await fetch(`${BASE}/teacher-sessions/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await teacherSessionError(res, msg('Failed to delete session'));
}
export async function apiTeacherHoursSummary(teacherId: string, from?: string, to?: string): Promise<{ totalHours: number; sessionCount: number }> {
  const params = new URLSearchParams({ teacherId, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const res = await fetch(`${BASE}/teacher-sessions/hours-summary?${params}`, { headers: authHeader() });
  if (!res.ok) return teacherSessionError(res, msg('Failed to load hours summary'));
  return res.json();
}
export async function apiListTeacherAttendance(filters?: { teacherId?: string; from?: string; to?: string }): Promise<TeacherAttendanceRecord[]> {
  const params = new URLSearchParams(Object.entries(filters ?? {}).filter(([, v]) => v) as [string, string][]);
  const qs = params.toString();
  const res = await fetch(`${BASE}/teacher-attendance${qs ? `?${qs}` : ''}`, { headers: authHeader() });
  if (!res.ok) return teacherSessionError(res, msg('Failed to load teacher attendance'));
  return (await res.json()).attendance as TeacherAttendanceRecord[];
}
export async function apiMarkTeacherAttendance(input: { teacherId: string; date: string; status: TeacherAttendanceStatus; justification?: string; classId?: string; replacementTeacherId?: string }): Promise<TeacherAttendanceRecord> {
  const res = await fetch(`${BASE}/teacher-attendance`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return teacherSessionError(res, msg('Failed to mark attendance'));
  return (await res.json()).attendance as TeacherAttendanceRecord;
}
export async function apiTeacherAttendanceStats(teacherId?: string): Promise<{ present: number; absent: number; late: number; justified: number }> {
  const res = await fetch(`${BASE}/teacher-attendance/stats${teacherId ? `?teacherId=${teacherId}` : ''}`, { headers: authHeader() });
  if (!res.ok) return teacherSessionError(res, msg('Failed to load stats'));
  return (await res.json()).stats;
}
// Teacher portal self-views
export async function apiMyTeacherSessions(): Promise<TeacherSession[]> {
  const res = await fetch(`${BASE}/portal/teacher/sessions`, { headers: authHeader() });
  if (!res.ok) return teacherSessionError(res, msg('Failed to load your sessions'));
  return (await res.json()).sessions as TeacherSession[];
}
const SESSION_CLOCK_ERROR: Record<'start' | 'end', TranslationKey> = {
  start: msg('Failed to start the session'),
  end: msg('Failed to end the session'),
};
export async function apiMySessionClock(id: string, action: 'start' | 'end'): Promise<TeacherSession> {
  const res = await fetch(`${BASE}/portal/teacher/sessions/${id}/${action}`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return teacherSessionError(res, SESSION_CLOCK_ERROR[action]);
  return (await res.json()).session as TeacherSession;
}
/** Auto-calc a teacher payment from ACTUAL clocked session hours. */
export async function apiCalculateTeacherPaymentFromSessions(teacherId: string, periodStart: string, periodEnd: string): Promise<{ teacherId: string; periodStart: string; periodEnd: string; totalHours: number; sessionCount: number; ratePerHour: number; amount: number }> {
  const res = await fetch(`${BASE}/teacher-payments/calculate-from-sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ teacherId, periodStart, periodEnd }) });
  if (!res.ok) return teacherSessionError(res, msg('Failed to calculate from sessions'));
  return (await res.json()).calculation;
}

// --- Deliberation (jury) ---------------------------------------------------------

export type DeliberationDecision = 'admis' | 'rattrapage' | 'ajourne' | 'admis_credit' | 'redoublant';
/** Mirror of the contracts' `deliberationStatus`: failing BOTH sessions reads « redoublant », not « ajourné ». */
export function deliberationStatus(decision: DeliberationDecision | null | undefined, failedResit: boolean | null | undefined): DeliberationDecision | null {
  if (!decision) return null;
  return decision === 'ajourne' && failedResit === true ? 'redoublant' : decision;
}
/** Engineering cycle only (the other programmes ignore it): the first session, or the resit (CC/DS kept, better exam). */
export type DeliberationSession = 'principale' | 'rattrapage';
export interface DeliberationStudentResult {
  studentId: string;
  studentName: string | null;
  /** Competition rank by final average; tied students share a rank. Absent on older snapshots. */
  rank?: number | null;
  /** Name parts — absent on older saved PVs, which then keep the name as stored. */
  firstName?: string | null;
  lastName?: string | null;
  gradeFormula: string;
  ccAverage: number | null;
  examAverage: number | null;
  rattrapageAverage: number | null;
  finalAverage: number | null;
  decision: DeliberationDecision | null;
  mention: string | null;
  /** Sat the resit and still not admitted (failed both sessions): reads « redoublant » (see `deliberationStatus`). Absent on older saved PVs. */
  failedResit?: boolean;
  /** Per module id over the study year; per semester its UE averages (by UE name) and average; absent on older saved PVs. */
  moduleAverages?: Record<string, number | null>;
  semesters?: Array<{ semester: number; unitAverages: Record<string, number | null>; average: number | null }>;
  /** The year's average — when set it is also finalAverage, the one the decision is taken on. */
  yearAverage?: number | null;
  /** Engineering rules only: the UEs under 8/20, and the ECTS of the graded modules under 10. */
  ueBelowFloor?: string[];
  creditsOwed?: number;
  /** ECTS of graded modules at or above 10. */
  creditsCapitalized?: number;
  /** ECTS of groups (UEs) whose weighted average is at or above 10. */
  creditsValidated?: number;
}
export interface DeliberationModuleColumn {
  moduleId: string;
  code: string;
  name: string;
  coefficient: number | null;
  credits: number;
  regime: string | null;
}
export interface DeliberationUnitColumn {
  name: string;
  coefficient: number;
  credits: number;
  modules: DeliberationModuleColumn[];
}
export interface DeliberationSemester {
  semester: number;
  credits: number;
  units: DeliberationUnitColumn[];
}
/** What the PV covers (one semester, or both of a study year), and everything the programme offers. */
export interface DeliberationYear {
  studyYear: number;
  credits: number;
  semesters: DeliberationSemester[];
  available: number[];
  /** Every semester of the programme with modules — the Semester selector's options. */
  options?: Array<{ studyYear: number; semester: number }>;
  /** Set when the PV covers ONE semester of `studyYear`; absent = the whole year (older saved PVs). */
  semester?: number;
}
export interface DeliberationData {
  classId: string;
  className: string | null;
  results: DeliberationStudentResult[];
  summary: { total: number; admis: number; rattrapage: number; ajourne: number; admisCredit?: number; redoublant?: number; admisPrincipale?: number; ungraded: number; classAverage: number | null };
  /** 'ingenieur' = the engineering jury rules were applied, for `session`. */
  rules?: 'ingenieur';
  session?: DeliberationSession;
  year?: DeliberationYear;
  /** Older (single-semester) saved PVs only. */
  semester?: { studyYear: number; semester: number };
}
/** PV workflow stage — mirrors packages/contracts/src/deliberation.ts. Sequential; 'draft' is also the reset target. */
export const PV_STATUSES = ['draft', 'submitted', 'reviewed', 'validated', 'published'] as const;
export type PvStatus = (typeof PV_STATUSES)[number];

export interface Deliberation {
  id: string;
  classId: string;
  data: DeliberationData;
  pvValidated: boolean;
  status: PvStatus;
  createdAt: string;
}
/** One line per UE owed (the school's "module", feedback #726), or per module that sits in no UE. */
export interface ModuleDebt {
  studentId: string;
  studentName: string | null;
  moduleId: string;
  moduleName: string | null;
  /** The UE owed; null when the line is a module that sits in no UE. */
  unit: string | null;
  average: number;
}

async function deliberationError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiComputeDeliberation(classId: string, pick: { studyYear?: number; semester?: number; session?: DeliberationSession } = {}): Promise<DeliberationData> {
  const res = await fetch(`${BASE}/deliberation/compute`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ classId, ...pick }) });
  if (!res.ok) return deliberationError(res, msg('Failed to compute the deliberation'));
  return (await res.json()).deliberation as DeliberationData;
}
export async function apiSaveDeliberation(classId: string, pick: { studyYear?: number; semester?: number; session?: DeliberationSession } = {}): Promise<Deliberation> {
  const res = await fetch(`${BASE}/deliberation/save`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ classId, ...pick }) });
  if (!res.ok) return deliberationError(res, msg('Failed to save the deliberation'));
  return (await res.json()).deliberation as Deliberation;
}
export async function apiListDeliberations(classId?: string): Promise<Deliberation[]> {
  const res = await fetch(`${BASE}/deliberation${classId ? `?classId=${classId}` : ''}`, { headers: authHeader() });
  if (!res.ok) return deliberationError(res, msg('Failed to load deliberations'));
  return (await res.json()).deliberations as Deliberation[];
}
export async function apiValidatePV(id: string): Promise<Deliberation> {
  const res = await fetch(`${BASE}/deliberation/${id}/validate-pv`, { method: 'POST', headers: authHeader() });
  if (!res.ok) return deliberationError(res, msg('Failed to validate the PV'));
  return (await res.json()).deliberation as Deliberation;
}
/** POST /deliberation/:id/status — advance (or reset to 'draft') the PV workflow. */
export async function apiSetPvStatus(id: string, status: PvStatus): Promise<Deliberation> {
  const res = await fetch(`${BASE}/deliberation/${id}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) return deliberationError(res, msg('Failed to update the PV status'));
  return (await res.json()).deliberation as Deliberation;
}
export async function apiModuleDebts(): Promise<ModuleDebt[]> {
  const res = await fetch(`${BASE}/deliberation/module-debts`, { headers: authHeader() });
  if (!res.ok) return deliberationError(res, msg('Failed to load module debts'));
  return (await res.json()).debts as ModuleDebt[];
}

/** Exam seating plan (iteam parity). */
export async function apiGenerateExamSeating(examId: string, seed?: number): Promise<ExamSeat[]> {
  const res = await fetch(`${BASE}/exams/${examId}/seating/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(seed !== undefined ? { seed } : {}) });
  if (!res.ok) { handleUnauthorized(res); const body = await res.json().catch(() => ({})); throw new Error(body.message ?? translate('Failed to generate the seating plan')); }
  return (await res.json()).seating as ExamSeat[];
}
export async function apiGetExamSeating(examId: string): Promise<ExamSeat[]> {
  const res = await fetch(`${BASE}/exams/${examId}/seating`, { headers: authHeader() });
  if (!res.ok) { handleUnauthorized(res); const body = await res.json().catch(() => ({})); throw new Error(body.message ?? translate('Failed to load the seating plan')); }
  return (await res.json()).seating as ExamSeat[];
}

// --- Audit + error logs -----------------------------------------------------------

export interface AuditLog {
  id: string;
  userEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}
export type ErrorSeverity = 'error' | 'warning' | 'info';
export interface ErrorLog {
  id: string;
  message: string;
  stack: string | null;
  url: string | null;
  severity: ErrorSeverity;
  userEmail: string | null;
  createdAt: string;
}

async function auditError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiListAuditLogs(filters?: { userEmail?: string; entityType?: string; action?: string; limit?: number; offset?: number; excludeTechnical?: boolean }): Promise<{ logs: AuditLog[]; total: number }> {
  const params = new URLSearchParams(Object.entries(filters ?? {}).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]));
  const qs = params.toString();
  const res = await fetch(`${BASE}/audit${qs ? `?${qs}` : ''}`, { headers: authHeader() });
  if (!res.ok) return auditError(res, msg('Failed to load audit logs'));
  return res.json();
}
export async function apiAuditStats(excludeTechnical = true): Promise<{ total: number; byAction: Record<string, number> }> {
  const res = await fetch(`${BASE}/audit/stats?excludeTechnical=${excludeTechnical}`, { headers: authHeader() });
  if (!res.ok) return auditError(res, msg('Failed to load audit stats'));
  return (await res.json()).stats;
}
export async function apiReportError(input: { message: string; stack?: string; url?: string; severity?: ErrorSeverity }): Promise<void> {
  await fetch(`${BASE}/errors`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) }).catch(() => undefined);
}
export async function apiListErrorLogs(severity?: ErrorSeverity, page?: { limit?: number; offset?: number }): Promise<{ errors: ErrorLog[]; total: number }> {
  const params = new URLSearchParams();
  if (severity) params.set('severity', severity);
  if (page?.limit !== undefined) params.set('limit', String(page.limit));
  if (page?.offset !== undefined) params.set('offset', String(page.offset));
  const qs = params.toString();
  const res = await fetch(`${BASE}/errors${qs ? `?${qs}` : ''}`, { headers: authHeader() });
  if (!res.ok) return auditError(res, msg('Failed to load error logs'));
  return res.json();
}
export async function apiErrorStats(): Promise<{ error: number; warning: number; info: number; last24h: number }> {
  const res = await fetch(`${BASE}/errors/stats`, { headers: authHeader() });
  if (!res.ok) return auditError(res, msg('Failed to load error stats'));
  return (await res.json()).stats;
}
export async function apiCleanupErrors(olderThanDays = 30): Promise<number> {
  const res = await fetch(`${BASE}/errors/cleanup?olderThanDays=${olderThanDays}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) return auditError(res, msg('Failed to clean up errors'));
  return (await res.json()).deleted as number;
}

/**
 * Report one client-side error to /errors (no-op when logged out).
 *
 * DEDUPED on message within a short window: React surfaces a single render
 * crash several times over (the boundary, plus React's own rethrow reaching
 * window.onerror twice in dev), which wrote three identical rows per incident
 * into the error log and made the list read as if the app had failed three
 * times. The log is a diagnosis tool — one incident should be one row.
 */
const REPORT_DEDUPE_MS = 5_000;
let lastReport = { message: '', at: 0 };
export function reportClientError(message: string, stack?: string): void {
  if (!getToken()) return;
  const now = Date.now();
  if (message === lastReport.message && now - lastReport.at < REPORT_DEDUPE_MS) return;
  lastReport = { message, at: now };
  apiReportError({ message: message.slice(0, 2000), stack: stack?.slice(0, 10000), url: window.location.href });
}

/** Global client-side error reporter — call once at app start (no-op when logged out). */
export function installErrorReporter(): void {
  window.addEventListener('error', (e) => reportClientError(e.message || 'Unhandled error', e.error?.stack));
  window.addEventListener('unhandledrejection', (e) => {
    const reason = (e as PromiseRejectionEvent).reason;
    reportClientError(reason?.message ?? String(reason ?? 'Unhandled rejection'), reason?.stack);
  });
}

// --- Bulk import ---------------------------------------------------------------

export interface ImportAnalysis {
  filename: string;
  headers: string[];
  rowCount: number;
  sample: Record<string, unknown>[];
  suggestion: { entityType: string; mapping: Record<string, string> } | null;
  entities: Record<string, Array<{ field: string; required: boolean }>>;
}
export interface ImportResult {
  entityType: string;
  total: number;
  created: number;
  updated: number;
  failed: Array<{ row: number; error: string }>;
}

async function importApiError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}

export async function apiAnalyzeImport(filename: string, contentBase64: string, entityType?: string): Promise<ImportAnalysis> {
  const res = await fetch(`${BASE}/import/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ filename, contentBase64, entityType }) });
  if (!res.ok) return importApiError(res, msg('Failed to analyze the file'));
  return res.json();
}
export async function apiExecuteImport(input: {
  filename: string;
  contentBase64: string;
  entityType: string;
  mapping: Record<string, string>;
  mode?: 'create' | 'upsert';
  upsertKey?: 'id' | 'email';
}): Promise<ImportResult> {
  const res = await fetch(`${BASE}/import/execute`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(input) });
  if (!res.ok) return importApiError(res, msg('Import failed'));
  return res.json();
}
// ---------------------------------------------------------------- file archive ---
/**
 * The school's file archive (Import → Library tab). Mirrors contracts/document.ts
 * ARCHIVE_MAX_FILE_BYTES / ARCHIVE_CHUNK_BYTES: a file is sent in 3 MB slices
 * because the production proxy refuses request bodies over 6 MB.
 */
export const ARCHIVE_MAX_FILE_BYTES = 100 * 1024 * 1024;
const ARCHIVE_CHUNK_BYTES = 3 * 1024 * 1024;
/** Mirrors contracts ARCHIVE_TRASH_DAYS: how long a deleted file stays restorable. */
export const ARCHIVE_TRASH_DAYS = 30;

export interface ArchiveFile {
  id: string;
  originalName: string;
  mimeType: string | null;
  sizeBytes: number;
  note: string | null;
  uploadedBy: string | null;
  createdAt: string;
  /** Set while the file is in the trash. */
  deletedAt: string | null;
  deletedBy: string | null;
}

/** The library, or with `trash` the files deleted in the last ARCHIVE_TRASH_DAYS days. */
export async function apiListArchiveFiles(trash = false): Promise<{ files: ArchiveFile[]; totalBytes: number }> {
  const res = await fetch(`${BASE}/import/archive${trash ? '?trash=1' : ''}`, { headers: authHeader() });
  if (!res.ok) return importApiError(res, msg('Failed to load the archive'));
  return res.json();
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error(translate('Failed to read the file')));
    reader.readAsDataURL(blob);
  });
}

/** POST /import/archive then one POST /import/archive/:id/chunk per slice; `onProgress` gets the bytes sent so far. */
export async function apiUploadArchiveFile(
  file: File,
  note: string | undefined,
  onProgress?: (sentBytes: number) => void,
): Promise<ArchiveFile> {
  const json = { 'Content-Type': 'application/json', ...authHeader() };
  const started = await fetch(`${BASE}/import/archive`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({
      originalName: file.name,
      sizeBytes: file.size,
      ...(file.type ? { mimeType: file.type } : {}),
      ...(note?.trim() ? { note: note.trim() } : {}),
    }),
  });
  if (!started.ok) return importApiError(started, msg('Failed to upload the file'));
  const { file: created } = (await started.json()) as { file: ArchiveFile };
  let offset = 0;
  while (offset < file.size) {
    const slice = file.slice(offset, offset + ARCHIVE_CHUNK_BYTES);
    const dataBase64 = await blobToBase64(slice);
    const res = await fetch(`${BASE}/import/archive/${encodeURIComponent(created.id)}/chunk`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ offset, dataBase64 }),
    });
    if (!res.ok) return importApiError(res, msg('Failed to upload the file'));
    offset += slice.size;
    onProgress?.(offset);
  }
  return created;
}

/** GET /import/archive/:id/download — saved under the name it was uploaded with. */
export async function apiDownloadArchiveFile(file: ArchiveFile): Promise<void> {
  const res = await fetch(`${BASE}/import/archive/${encodeURIComponent(file.id)}/download`, { headers: authHeader() });
  if (!res.ok) return importApiError(res, msg('Failed to download the file'));
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = file.originalName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function apiDeleteArchiveFile(id: string): Promise<void> {
  const res = await fetch(`${BASE}/import/archive/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await importApiError(res, msg('Failed to delete the file'));
}

/** Puts a file back from the trash into the library. */
export async function apiRestoreArchiveFile(id: string): Promise<void> {
  const res = await fetch(`${BASE}/import/archive/${encodeURIComponent(id)}/restore`, { method: 'POST', headers: authHeader() });
  if (!res.ok) await importApiError(res, msg('Failed to restore the file'));
}

/** GET /import/template/:entityType — a blank CSV whose headers already match the field synonyms. */
export async function apiDownloadImportTemplate(entityType: string): Promise<string> {
  const res = await fetch(`${BASE}/import/template/${entityType}`, { headers: authHeader() });
  if (!res.ok) return importApiError(res, msg('Failed to download the template'));
  return res.text();
}

// --- AI-assisted import (Admin, feature `ai-import`) -------------------------------
// Mirrors apps/gateway/src/import/assisted-import.service.ts (hand-mirrored: the web app
// does not import @eduscola/contracts).

export type AssistEntity = 'students' | 'teachers';
export type AssistIssue = 'missing_name' | 'missing_email' | 'exists' | 'duplicate_in_file' | 'class_not_found' | 'class_ambiguous';
export interface AssistRecord {
  key: string;
  entity: AssistEntity;
  fields: Record<string, string>;
  source: { sheet?: string; row?: number; part?: number };
  issues: AssistIssue[];
  matchedClass: string | null;
}
export type AssistWarning =
  | { code: 'sheet_not_recognised' | 'sheet_unreadable' | 'sheet_skipped'; sheet: string }
  | { code: 'part_unreadable'; part: number }
  | { code: 'too_many_records' };
export interface AssistJob {
  id: string;
  filename: string;
  status: 'queued' | 'running' | 'waiting' | 'done' | 'failed';
  waiting: 'pace' | 'capacity' | null;
  totalCalls: number;
  doneCalls: number;
  error: 'cap_exceeded' | 'not_configured' | 'ai_busy' | 'ai_failed' | null;
  warnings: AssistWarning[];
  records: AssistRecord[];
}
export interface AssistApplyResult {
  created: { students: number; teachers: number; parents: number };
  classAssigned: number;
  failed: Array<{ key: string; name: string; issue: AssistIssue | null; error: string | null }>;
}

export async function apiStartAssistedImport(filename: string, contentBase64: string): Promise<AssistJob> {
  const res = await fetch(`${BASE}/import/assist`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ filename, contentBase64 }) });
  if (!res.ok) return importApiError(res, msg('Failed to analyze the file'));
  return res.json();
}
export async function apiGetAssistedImport(id: string): Promise<AssistJob> {
  const res = await fetch(`${BASE}/import/assist/${encodeURIComponent(id)}`, { headers: authHeader() });
  if (!res.ok) return importApiError(res, msg('Failed to analyze the file'));
  return res.json();
}
export async function apiApplyAssistedImport(id: string, records: Array<{ key: string; fields: Record<string, string> }>): Promise<AssistApplyResult> {
  const res = await fetch(`${BASE}/import/assist/${encodeURIComponent(id)}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ records }) });
  if (!res.ok) return importApiError(res, msg('Import failed'));
  return res.json();
}
export async function apiCancelAssistedImport(id: string): Promise<void> {
  await fetch(`${BASE}/import/assist/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authHeader() }).catch(() => undefined);
}

// --- Daily planning ---------------------------------------------------------------

export interface DailyPlanning {
  date: string;
  dayOfWeek: number;
  isoWeek: number;
  weekParity: 'even' | 'odd';
  holiday: { id: string; title: string; type: string } | null;
  events: Array<{ id: string; title: string; type: string }>;
  slots: TimetableSlot[];
}
export async function apiDailyPlanning(date: string): Promise<DailyPlanning> {
  const res = await fetch(`${BASE}/timetable/daily?date=${date}`, { headers: authHeader() });
  if (!res.ok) { handleUnauthorized(res); const body = await res.json().catch(() => ({})); throw new Error(body.message ?? translate('Failed to load the day planning')); }
  return res.json();
}

// --- Administration (read-only, tenant-scoped — see CLAUDE.md "Administration" phase) --------

export interface TenantDatabaseStatus {
  schema: string;
  tableCount: number;
  totalSizeBytes: number;
  tables: {
    name: string;
    rowCount: number;
    totalSizeBytes: number;
    indexSizeBytes: number;
    indexCount: number;
    seqScans: number;
    idxScans: number;
  }[];
}
async function administrationError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? translate(fallback));
}
/** GET /administration/database/status — read-only metrics for THIS tenant's own schema. No SQL input, ever. */
export async function apiGetTenantDatabaseStatus(): Promise<{ connected: boolean; status: TenantDatabaseStatus | null }> {
  const res = await fetch(`${BASE}/administration/database/status`, { headers: authHeader() });
  if (!res.ok) return administrationError(res, msg('Failed to load database status'));
  return res.json();
}

export interface YearCopyResult {
  sourceYearId: string;
  destinationYearId: string;
  groups: string[];
  tables: Array<{ table: string; copied: number; kept: number; skipped: number }>;
}

/** POST /administration/year-copy — copy selected data into another year. Existing destination rows stay. */
export async function apiCopyAcademicYear(input: {
  sourceYearId: string;
  destinationYearId?: string;
  newYear?: { name: string; startDate: string; endDate: string };
  groups: string[];
}): Promise<YearCopyResult> {
  const res = await fetch(`${BASE}/administration/year-copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return administrationError(res, msg('The academic year could not be copied'));
  return res.json();
}

export interface BackupStatus {
  status: 'success' | 'failed';
  timestamp: string;
  file: string;
  sizeBytes: number;
  retention: { dailyKept: number; weeklyKept: number; monthlyKept: number; dailyMax: number; weeklyMax: number; monthlyMax: number };
}

export type PluginMarketplaceStatus = 'available' | 'installed' | 'enabled' | 'disabled' | 'failed' | 'uninstalled';
export interface PluginMarketplacePlugin {
  id: string;
  name: string;
  displayName: string;
  description: string;
  category: string;
  icon: string | null;
  version: string;
  publisher: string;
  official: boolean;
  documentationUrl: string | null;
  compatibility: { minPlatformVersion: string; maxPlatformVersion?: string };
  dependencies: string[];
  capabilities: string[];
  permissions: string[];
  configurationSchema: Record<string, unknown> | null;
  installationStatus: PluginMarketplaceStatus;
  installedVersion: string | null;
  hasConfiguration: boolean;
  lifecycleError: string | null;
  entitled: boolean;
  compatible: boolean;
  dependenciesSatisfied: boolean;
  updateAvailable: boolean;
  required: boolean;
}

/** GET /administration/marketplace — the tenant's view of the live plugin registry. */
export async function apiListMarketplacePlugins(): Promise<PluginMarketplacePlugin[]> {
  const res = await fetch(`${BASE}/administration/marketplace`, { headers: authHeader() });
  if (!res.ok) return administrationError(res, msg('Failed to load marketplace plugins'));
  return ((await res.json()) as { plugins: PluginMarketplacePlugin[] }).plugins;
}

export async function apiMarketplacePluginAction(
  pluginId: string,
  operation: 'install' | 'activate' | 'deactivate' | 'update' | 'uninstall',
): Promise<void> {
  const res = await fetch(`${BASE}/administration/marketplace/${encodeURIComponent(pluginId)}/${operation}`, {
    method: 'POST',
    headers: authHeader(),
  });
  if (!res.ok) return administrationError(res, msg('Failed to update plugin installation'));
}

export async function apiConfigureMarketplacePlugin(
  pluginId: string,
  configuration: Record<string, unknown>,
): Promise<void> {
  const res = await fetch(`${BASE}/administration/marketplace/${encodeURIComponent(pluginId)}/configuration`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(configuration),
  });
  if (!res.ok) return administrationError(res, msg('Failed to update plugin installation'));
}
/** GET /administration/backups/status — read-only status of the ops-run cron backup. No trigger, no restore. */
export async function apiGetBackupStatus(): Promise<{ configured: boolean; backup: BackupStatus | null }> {
  const res = await fetch(`${BASE}/administration/backups/status`, { headers: authHeader() });
  if (!res.ok) return administrationError(res, msg('Failed to load backup status'));
  return res.json();
}

/** Mirrors DataExport in contracts/data-export.ts. */
export interface DataExport {
  id: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  tablesDone: number;
  tablesTotal: number;
  rows: number;
  files: number;
  sizeBytes: number | null;
  filename: string;
  requestedAt: string;
  expiresAt: string | null;
}
/** GET /administration/export — the caller's latest full export of the school's database. */
export async function apiGetDataExport(): Promise<DataExport | null> {
  const res = await fetch(`${BASE}/administration/export`, { headers: authHeader() });
  if (!res.ok) return administrationError(res, msg('The export could not be loaded'));
  return ((await res.json()) as { export: DataExport | null }).export;
}
/** POST /administration/export — starts it in the background; the password is asked again. */
export async function apiStartDataExport(password: string): Promise<DataExport> {
  const res = await fetch(`${BASE}/administration/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ password }),
  });
  if (res.status === 429) throw new Error(translate(msg('Too many attempts. Try again in 15 minutes.')));
  if (res.status === 403) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message === 'Current password is incorrect' ? translate(msg('This password is not correct.')) : translate(msg('Sign in with your own Admin account to export the database.')));
  }
  if (!res.ok) return administrationError(res, msg('The export could not be started'));
  return ((await res.json()) as { export: DataExport }).export;
}
export async function apiDownloadDataExport(item: DataExport): Promise<void> {
  const res = await fetch(`${BASE}/administration/export/${encodeURIComponent(item.id)}/download`, { headers: authHeader() });
  if (res.status === 404) throw new Error(translate(msg('This export is no longer available. Prepare a new one.')));
  if (!res.ok) return administrationError(res, msg('The export could not be downloaded'));
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = item.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ============================== Planning (séances) ========================= */

/**
 * A séance is a RECURRING WEEKLY TEMPLATE — day-of-week + start/end time, bound
 * to an academic year — not a one-off dated event. `apiPlanningWeek` expands the
 * templates onto one concrete week, which is where holidays and per-date
 * cancellations apply.
 *
 * `dayOfWeek` is 1 = Monday … 7 = Sunday (the timetable module's own slots use
 * 0-6; the two never mix).
 */
export interface Seance {
  id: string;
  /** The course id, or null for a personalised subject. */
  matiereId: string | null;
  /** The personalised subject typed by the school, when there is no course. */
  matiereLabel: string | null;
  matiereName: string | null;
  professeurId: string | null;
  professeurName: string | null;
  classeId: string;
  classeName: string | null;
  academicYearId: string;
  salleId: string | null;
  /** The room's name, or "En ligne (Teams)" for an online séance. */
  salleName: string | null;
  /** Runs online (Teams) rather than in a room. */
  online: boolean;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity: 'all' | 'even' | 'odd';
  validFrom: string | null;
  validTo: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeanceInput {
  /** The course id — omit/clear it when using `matiereLabel`. */
  matiereId?: string | null;
  /** A personalised subject that has no course record. */
  matiereLabel?: string | null;
  professeurId?: string | null;
  classeId: string;
  academicYearId: string;
  salleId?: string | null;
  /** Online (Teams): no room. Overrides salleId. */
  online?: boolean;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity?: 'all' | 'even' | 'odd';
  validFrom?: string | null;
  validTo?: string | null;
  notes?: string | null;
  /** Save despite conflicts — what "Enregistrer quand même" sends. */
  force?: boolean;
}

export type SeanceConflictKind = 'professeur' | 'classe' | 'salle';
export interface SeanceConflict {
  kind: SeanceConflictKind;
  seance: Seance;
}

export interface SeanceOccurrence {
  seance: Seance;
  date: string;
  cancelled: boolean;
  cancelReason: string | null;
}

export interface PlanningWeekDay {
  date: string;
  dayOfWeek: number;
  holiday: { id: string; title: string; type: string } | null;
  occurrences: SeanceOccurrence[];
}

export interface PlanningWeek {
  weekStart: string;
  weekEnd: string;
  isoWeek: number;
  weekParity: 'even' | 'odd';
  days: PlanningWeekDay[];
}

/**
 * A `type` rather than an `interface` on purpose: only a type alias gets the
 * implicit index signature that makes it assignable to Record<string, unknown>,
 * which is what `planningQuery` iterates.
 */
export type PlanningFilters = {
  academicYearId?: string;
  classeId?: string;
  professeurId?: string;
  matiereId?: string;
  salleId?: string;
};

/**
 * A 409 from a planning write. The clashing séances travel on the error itself
 * so the modal can SHOW them — "il y a un conflit" with no way to see what
 * conflicts is not actionable.
 */
export class SeanceConflictError extends Error {
  readonly conflicts: SeanceConflict[];
  constructor(message: string, conflicts: SeanceConflict[]) {
    super(message);
    this.name = 'SeanceConflictError';
    this.conflicts = conflicts;
  }
}

async function planningError(res: Response, fallback: TranslationKey): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  if (res.status === 409 && Array.isArray(body?.conflicts)) {
    throw new SeanceConflictError(body.message ?? translate(fallback), body.conflicts as SeanceConflict[]);
  }
  throw new Error(body.message ?? translate(fallback));
}

function planningQuery(filters?: Record<string, unknown>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters ?? {})) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  return qs.toString() ? `?${qs}` : '';
}

/** GET /planning/week — the weekly grid. `weekStart` may be any date in the week. */
export async function apiPlanningWeek(
  weekStart: string,
  filters?: PlanningFilters,
  includeWeekend?: boolean,
): Promise<PlanningWeek> {
  const suffix = planningQuery({ ...filters, weekStart, ...(includeWeekend ? { includeWeekend: true } : {}) });
  const res = await fetch(`${BASE}/planning/week${suffix}`, { headers: authHeader() });
  if (!res.ok) return planningError(res, msg('Failed to load the planning'));
  return (await res.json()) as PlanningWeek;
}

/** GET /planning/seances — the séance templates matching the filters. */
export async function apiListSeances(filters?: PlanningFilters): Promise<Seance[]> {
  const res = await fetch(`${BASE}/planning/seances${planningQuery(filters)}`, { headers: authHeader() });
  if (!res.ok) return planningError(res, msg('Failed to load sessions'));
  return (await res.json()).seances as Seance[];
}

/** POST /planning/seances — 409 (SeanceConflictError) unless `force` is set. */
export async function apiCreateSeance(input: SeanceInput): Promise<{ seance: Seance; conflicts: SeanceConflict[] }> {
  const res = await fetch(`${BASE}/planning/seances`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return planningError(res, msg('Failed to save the session'));
  return (await res.json()) as { seance: Seance; conflicts: SeanceConflict[] };
}

/** PATCH /planning/seances/:id — 409 (SeanceConflictError) unless `force` is set. */
export async function apiUpdateSeance(
  id: string,
  patch: Partial<SeanceInput>,
): Promise<{ seance: Seance; conflicts: SeanceConflict[] }> {
  const res = await fetch(`${BASE}/planning/seances/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return planningError(res, msg('Failed to update the session'));
  return (await res.json()) as { seance: Seance; conflicts: SeanceConflict[] };
}

/** DELETE /planning/seances/:id — soft delete. */
export async function apiDeleteSeance(id: string): Promise<void> {
  const res = await fetch(`${BASE}/planning/seances/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await planningError(res, msg('Failed to delete the session'));
}

/** POST /planning/seances/:id/duplicate — copy to another day/time. */
export async function apiDuplicateSeance(
  id: string,
  target?: { dayOfWeek?: number; startTime?: string; endTime?: string; weekParity?: 'all' | 'even' | 'odd'; force?: boolean },
): Promise<{ seance: Seance; conflicts: SeanceConflict[] }> {
  const res = await fetch(`${BASE}/planning/seances/${id}/duplicate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(target ?? {}),
  });
  if (!res.ok) return planningError(res, msg('Duplication failed'));
  return (await res.json()) as { seance: Seance; conflicts: SeanceConflict[] };
}

/** POST /planning/conflicts — preview, no write. */
export async function apiCheckSeanceConflicts(input: {
  academicYearId: string;
  professeurId?: string;
  classeId?: string;
  salleId?: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity?: 'all' | 'even' | 'odd';
  validFrom?: string;
  validTo?: string;
  excludeSeanceId?: string;
}): Promise<{ hasConflict: boolean; conflicts: SeanceConflict[] }> {
  const res = await fetch(`${BASE}/planning/conflicts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return planningError(res, msg('Failed to check conflicts'));
  return (await res.json()) as { hasConflict: boolean; conflicts: SeanceConflict[] };
}

/** The school's named séance time slots — mirrors SeanceSlotResponse in contracts. */
export interface SeanceSlot {
  label: string;
  dayGroup: 'weekdays' | 'saturday';
  startTime: string;
  endTime: string;
  position: number;
}

/** GET /planning/slots — the slots the séance form offers (built-in defaults until the school saves its own). */
export async function apiListSeanceSlots(): Promise<{ slots: SeanceSlot[]; isDefault: boolean }> {
  const res = await fetch(`${BASE}/planning/slots`, { headers: authHeader() });
  if (!res.ok) return planningError(res, msg('Failed to load the time slots'));
  return res.json();
}

/** PUT /planning/slots — replace the whole list (Admin/Manager). An empty list restores the defaults. */
export async function apiSetSeanceSlots(slots: Array<Pick<SeanceSlot, 'label' | 'dayGroup' | 'startTime' | 'endTime'>>): Promise<{ slots: SeanceSlot[]; isDefault: boolean }> {
  const res = await fetch(`${BASE}/planning/slots`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ slots }),
  });
  if (!res.ok) return planningError(res, msg('Failed to save the time slots'));
  return res.json();
}

/** POST /planning/seances/:id/cancel — cancel ONE date, keeping the template. */
export async function apiCancelSeanceOccurrence(id: string, date: string, reason?: string): Promise<void> {
  const res = await fetch(`${BASE}/planning/seances/${id}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ date, ...(reason ? { reason } : {}) }),
  });
  if (!res.ok) await planningError(res, msg('Cancellation failed'));
}

/** POST /planning/seances/:id/restore — undo a per-date cancellation. */
export async function apiRestoreSeanceOccurrence(id: string, date: string): Promise<void> {
  const res = await fetch(`${BASE}/planning/seances/${id}/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ date }),
  });
  if (!res.ok) await planningError(res, msg('Restore failed'));
}

// --- Health internships: health file, placements, evaluation booklet, follow-up ---
// Hand-mirrored from packages/contracts/src/health-internship.ts.

export type HealthClearanceDocumentKind = 'rc_insurance' | 'vaccination' | 'medical_fitness';
export type HealthClearanceStatus = 'draft' | 'submitted' | 'verified' | 'rejected';
export type HealthClearanceMissing = 'rc_policy_number' | 'rc_expiry' | 'rc_expired' | HealthClearanceDocumentKind;
export interface HealthClearanceFile {
  studentId: string;
  studentName: string | null;
  status: HealthClearanceStatus;
  rcPolicyNumber: string | null;
  rcExpiresAt: string | null;
  reviewNote: string | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  documents: Array<{ kind: HealthClearanceDocumentKind; filename: string; sizeBytes: number; uploadedAt: string }>;
  missing: HealthClearanceMissing[];
}
export type HealthPlacementStatus = 'pending' | 'accepted' | 'refused' | 'cancelled' | 'completed';
export type HealthPlacementAlert = 'dates_missing' | 'no_follow_up' | 'evaluation_missing' | 'insurance_expires_before_end';
export interface HealthPlacement {
  id: string;
  studentId: string;
  studentName: string | null;
  hospitalId: string;
  hospitalName: string | null;
  departmentId: string;
  departmentName: string | null;
  status: HealthPlacementStatus;
  motivation: string | null;
  decisionNote: string | null;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  decidedAt: string | null;
  evaluation?: { status: 'draft' | 'submitted'; total: number; maxTotal: number; submittedAt: string | null } | null;
  followUpCount?: number;
  lastFollowUpOn?: string | null;
  alerts?: HealthPlacementAlert[];
}
export interface HealthEvaluationCriterion {
  id: string;
  label: string;
  description: string | null;
  maxPoints: number;
  position: number;
  isActive: boolean;
}
export interface HealthEvaluation {
  placementId: string;
  status: 'draft' | 'submitted';
  comment: string | null;
  evaluatorName: string | null;
  evaluatorRole: 'supervisor' | 'staff' | null;
  total: number;
  maxTotal: number;
  submittedAt: string | null;
  scores: Array<{ criterionId: string; label: string; description: string | null; maxPoints: number; points: number | null }>;
}
export interface HealthEvaluationInput {
  scores: Array<{ criterionId: string; points: number }>;
  comment?: string | null;
  evaluatorName?: string | null;
  submit?: boolean;
}
export interface HealthEvaluationLinkPreview {
  studentName: string | null;
  hospitalName: string | null;
  departmentName: string | null;
  startDate: string | null;
  endDate: string | null;
  evaluation: HealthEvaluation;
}
export type HealthFollowUpKind = 'visit' | 'call' | 'incident' | 'remark';
export interface HealthFollowUpEntry {
  id: string;
  placementId: string;
  kind: HealthFollowUpKind;
  occurredOn: string;
  note: string;
  authorName: string | null;
  createdAt: string;
}

async function healthJson<T>(path: string, fallback: TranslationKey, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${HEALTH_STAGES_API}${path}`, {
    method,
    headers: body === undefined ? authHeader() : { 'Content-Type': 'application/json', ...authHeader() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) return healthInternshipsError(res, fallback);
  return (await res.json()) as T;
}
const seg = encodeURIComponent;

/** `studentId` omitted = the signed-in student's own file. */
const healthFilePath = (studentId?: string) => (studentId ? `/health-files/${seg(studentId)}` : '/health-file/mine');

export async function apiGetHealthFile(studentId?: string): Promise<HealthClearanceFile> {
  return (await healthJson<{ file: HealthClearanceFile }>(healthFilePath(studentId), msg('Failed to load the health file'))).file;
}
export async function apiListHealthFiles(): Promise<HealthClearanceFile[]> {
  return (await healthJson<{ files: HealthClearanceFile[] }>('/health-files', msg('Failed to load the health file'))).files;
}
export async function apiSaveHealthFile(input: { rcPolicyNumber: string | null; rcExpiresAt: string | null }, studentId?: string): Promise<HealthClearanceFile> {
  return (await healthJson<{ file: HealthClearanceFile }>(healthFilePath(studentId), msg('Failed to save the health file'), 'PUT', input)).file;
}
export async function apiUploadHealthFileDocument(kind: HealthClearanceDocumentKind, input: HealthApprovalDocumentInput, studentId?: string): Promise<HealthClearanceFile> {
  return (await healthJson<{ file: HealthClearanceFile }>(`${healthFilePath(studentId)}/documents/${seg(kind)}`, msg('Failed to upload the file'), 'PUT', input)).file;
}
export async function apiDownloadHealthFileDocument(kind: HealthClearanceDocumentKind, filename: string, studentId?: string): Promise<void> {
  const res = await fetch(`${HEALTH_STAGES_API}${healthFilePath(studentId)}/documents/${seg(kind)}`, { headers: authHeader() });
  if (!res.ok) return healthInternshipsError(res, msg('Failed to download the file'));
  await downloadHealthApprovalDocument(res, filename);
}
export async function apiSubmitHealthFile(): Promise<HealthClearanceFile> {
  return (await healthJson<{ file: HealthClearanceFile }>('/health-file/mine/submit', msg('Failed to save the health file'), 'POST')).file;
}
export async function apiReviewHealthFile(studentId: string, input: { decision: 'verify' | 'reject'; note?: string | null }): Promise<HealthClearanceFile> {
  return (await healthJson<{ file: HealthClearanceFile }>(`/health-files/${seg(studentId)}/review`, msg('Failed to save the health file'), 'POST', input)).file;
}

export async function apiListMyHealthPlacements(): Promise<HealthPlacement[]> {
  return (await healthJson<{ placements: HealthPlacement[] }>('/placements/mine', msg('Failed to load placements'))).placements;
}
export async function apiListHealthPlacements(): Promise<HealthPlacement[]> {
  return (await healthJson<{ placements: HealthPlacement[] }>('/placements', msg('Failed to load placements'))).placements;
}
export async function apiApplyHealthPlacement(input: { hospitalId: string; departmentId: string; motivation?: string | null }): Promise<HealthPlacement> {
  return (await healthJson<{ placement: HealthPlacement }>('/placements', msg('Failed to send the application'), 'POST', input)).placement;
}
/** Staff: put a student in any hospital's department (same gates and place counter as a student's own choice). */
export async function apiAssignHealthPlacement(
  input: { studentId: string; hospitalId: string; departmentId: string; note?: string | null; startDate?: string | null; endDate?: string | null },
): Promise<HealthPlacement> {
  return (await healthJson<{ placement: HealthPlacement }>('/placements/assign', msg('Failed to save the placement'), 'POST', input)).placement;
}
export async function apiCancelMyHealthPlacement(id: string): Promise<HealthPlacement> {
  return (await healthJson<{ placement: HealthPlacement }>(`/placements/${seg(id)}/cancel`, msg('Failed to save the placement'), 'POST')).placement;
}
export async function apiDecideHealthPlacement(
  id: string,
  input: { decision: 'accept' | 'refuse'; note?: string | null; startDate?: string | null; endDate?: string | null },
): Promise<HealthPlacement> {
  return (await healthJson<{ placement: HealthPlacement }>(`/placements/${seg(id)}/decision`, msg('Failed to save the placement'), 'POST', input)).placement;
}
export async function apiUpdateHealthPlacement(
  id: string,
  patch: { startDate?: string | null; endDate?: string | null; status?: 'completed' | 'cancelled' },
): Promise<HealthPlacement> {
  return (await healthJson<{ placement: HealthPlacement }>(`/placements/${seg(id)}`, msg('Failed to save the placement'), 'PATCH', patch)).placement;
}

export async function apiListHealthEvaluationCriteria(): Promise<HealthEvaluationCriterion[]> {
  return (await healthJson<{ criteria: HealthEvaluationCriterion[] }>('/evaluation-criteria', msg('Failed to load the evaluation grid'))).criteria;
}
export async function apiCreateHealthEvaluationCriterion(input: { label: string; description?: string | null; maxPoints: number }): Promise<HealthEvaluationCriterion> {
  return (await healthJson<{ criterion: HealthEvaluationCriterion }>('/evaluation-criteria', msg('Failed to save the evaluation grid'), 'POST', input)).criterion;
}
export async function apiUpdateHealthEvaluationCriterion(
  id: string,
  patch: { label?: string; description?: string | null; maxPoints?: number; position?: number; isActive?: boolean },
): Promise<HealthEvaluationCriterion> {
  return (await healthJson<{ criterion: HealthEvaluationCriterion }>(`/evaluation-criteria/${seg(id)}`, msg('Failed to save the evaluation grid'), 'PATCH', patch)).criterion;
}
export async function apiDeleteHealthEvaluationCriterion(id: string): Promise<void> {
  await healthJson<unknown>(`/evaluation-criteria/${seg(id)}`, msg('Failed to save the evaluation grid'), 'DELETE');
}
/** null = (student) the evaluator has not submitted the booklet yet. */
export async function apiGetHealthEvaluation(placementId: string): Promise<HealthEvaluation | null> {
  return (await healthJson<{ evaluation: HealthEvaluation | null }>(`/placements/${seg(placementId)}/evaluation`, msg('Failed to load the evaluation'))).evaluation;
}
export async function apiSaveHealthEvaluation(placementId: string, input: HealthEvaluationInput): Promise<HealthEvaluation> {
  return (await healthJson<{ evaluation: HealthEvaluation }>(`/placements/${seg(placementId)}/evaluation`, msg('Failed to save the evaluation'), 'PUT', input)).evaluation;
}
export async function apiCreateHealthEvaluationLink(
  placementId: string,
  email?: string | null,
): Promise<{ url: string; expiresAt: string; email: string | null; emailed: boolean }> {
  return healthJson(`/placements/${seg(placementId)}/evaluation-link`, msg('Failed to create the link'), 'POST', { email: email || null });
}

export async function apiListHealthFollowUps(placementId: string): Promise<HealthFollowUpEntry[]> {
  return (await healthJson<{ entries: HealthFollowUpEntry[] }>(`/placements/${seg(placementId)}/follow-ups`, msg('Failed to load the follow-up'))).entries;
}
export async function apiCreateHealthFollowUp(placementId: string, input: { kind: HealthFollowUpKind; occurredOn: string; note: string }): Promise<HealthFollowUpEntry> {
  return (await healthJson<{ entry: HealthFollowUpEntry }>(`/placements/${seg(placementId)}/follow-ups`, msg('Failed to save the follow-up'), 'POST', input)).entry;
}
export async function apiDeleteHealthFollowUp(placementId: string, id: string): Promise<void> {
  await healthJson<unknown>(`/placements/${seg(placementId)}/follow-ups/${seg(id)}`, msg('Failed to save the follow-up'), 'DELETE');
}

// The hospital supervisor's link: no session, the token is the credential.
// No session on purpose: the link IS the credential, and a stored session for another school would only get in the way.
const externalInit = (extra: RequestInit = {}): RequestInit => ({ credentials: 'omit', ...extra, headers: { ...tenantHeader(), ...(extra.headers as Record<string, string> | undefined) } });

export async function apiHealthEvaluationLinkPreview(token: string): Promise<HealthEvaluationLinkPreview> {
  const res = await fetch(`${BASE}/health-plugin/external/evaluation/${seg(token)}`, externalInit());
  if (!res.ok) return publicError(res, msg('This link is not valid or has expired.'));
  return (await res.json()) as HealthEvaluationLinkPreview;
}
export async function apiHealthEvaluationLinkSubmit(token: string, input: HealthEvaluationInput): Promise<void> {
  const res = await fetch(`${BASE}/health-plugin/external/evaluation/${seg(token)}`, externalInit({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
  if (!res.ok) await publicError(res, msg('Your answer could not be sent.'));
}
