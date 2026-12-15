# Authentication and authorization

> **Status:** current state, verified 2026-09-24 against `apps/gateway/src/`.
> Part of the [architecture docs](overview.md).

All authentication and authorization happens in the **gateway**. Identity,
membership and role data live in the control plane (core) and are read over
the bus (`CoreClient`, `apps/gateway/src/core-client.service.ts`). Plugins
never see a token; they receive a `tenantId` in their execution context.

## Identity model

- **One account per person AND per school.** `control_plane.users` is unique on
  (`email`, `tenant_id`), with an Argon2 `password_hash`, optional TOTP MFA
  secret, optional SSO ids, and `is_super_admin` / `is_suspended` /
  `admin_profile` flags. The accounts one address has in several schools are
  separate in everything, and no school can see another's.
- **Membership is the member list.** `user_tenants(user_id, tenant_id, role_id)`
  has exactly one row per account, for its own school.
- **Roles are per tenant** (`control_plane.roles`). Default roles are seeded
  per tenant (`seedDefaultRoles`). `roles.permissions` is JSONB
  `{view: string[], write: string[]} | null`, where `null` means
  unrestricted. It is read through `normalizeRolePermissions()`
  (`packages/contracts/src/role.ts`), which also accepts the legacy flat array.

## Authentication

### Password login

`POST /auth/login` (`apps/gateway/src/auth/auth.controller.ts`):

1. Find the school: `tenantCode` in the body → the request's subdomain → none
   (the main site).
2. With a school, verify the password of THAT school's account; without one,
   open the first account of the address whose own password matches
   (`accountForCredentials`, Argon2). Failure → 401 "Wrong username or
   password", also when the address only exists in another school.
3. Refuse if the school is soft-deleted, if the **user** is suspended, or if
   the **tenant** is suspended (unless the user is a super admin).
4. If MFA is enabled, return `{ mfaRequired, mfaToken }` instead of a session.
   `mfaToken` is a 5-minute JWT with `scope: 'mfa'` bound to the resolved
   school. The client completes with `POST /auth/mfa/login` (TOTP) or
   `POST /auth/mfa/recovery`.
5. Otherwise issue the session JWT.

Other entry points in the same controller: `POST /auth/register` (public
signup, creates a school), `POST /auth/schools` (signed-in user creates
another school, with a separate account there),
`POST /auth/forgot-password` / reset, MFA setup/verify/disable, email
verification, logout. SSO lives in `auth/sso.controller.ts` under
`/auth/sso/:provider` and `/auth/sso/:provider/callback`.

### The session token

`AuthService.issueToken` (`apps/gateway/src/auth/auth.service.ts`) signs a
JWT with `AUTH_SECRET`. The claims (`UserClaims`):

| Claim | Meaning |
|---|---|
| `userId`, `email` | the account |
| `tenantId` | **the one school this session is for** |
| `role` | the role name in that school (or `null`) |
| `jti` | unique id, used for revocation |
| `emailVerified`, `mfaEnabled`, `mfaGraceUntil` | state stamped at issue time |
| `fp` | device fingerprint (only when fingerprinting is enabled) |
| `isSuperAdmin` | platform owner flag, copied from `users.is_super_admin` at login |

Lifetime: `JWT_EXPIRY` (default 8 h), or `ADMIN_JWT_EXPIRY` (default 15 min)
when `isSuperAdmin` is true. The SPA sends it as `Authorization: Bearer`. The
gateway also accepts a `token` cookie.

### Revocation

`TokenBlacklistService` (`auth/token-blacklist.service.ts`) holds:

- a map of revoked `jti`s (logout);
- a per-user **epoch** (`bumpUser`). Tokens issued before it are stale. Used
  after suspension, password reset and admin password changes.

**Both are in-process memory.** They're lost on restart and not shared
between processes. The service's own comment names Redis as the
multi-instance option; it isn't wired. Core also records
`users.sessions_valid_after` in the database, but the gateway doesn't read it
per request (see the comments in `auth.controller.ts` and
`admin/admin-users.controller.ts`). The code paths that end sessions therefore
also call `blacklist.bumpUser()` explicitly. After a gateway restart, a token
revoked only in memory is valid again until it expires.

## Per-request pipeline

Order of execution for every request (`apps/gateway/src/gateway.module.ts`):

```mermaid
flowchart TD
  A[MetricsMiddleware] --> B[cookieParser]
  B --> C["SecurityHeadersMiddleware"]
  C --> D["RateLimitMiddleware<br/>(opt-in: RATE_LIMIT=true)"]
  D --> E["OriginGuardMiddleware<br/>(mutating requests)"]
  E --> F["SubdomainTenantResolver<br/>req.tenantCode"]
  F --> G["ContextMiddleware<br/>verify JWT → req.user + request context"]
  G --> H["MfaEnforcementMiddleware<br/>(opt-in: MFA_ENFORCED=true)"]
  H --> I["DeletedTenantGuard (global APP_GUARD)"]
  I --> J["Controller guards:<br/>AuthGuard → FeatureGuard → RolesGuard<br/>(or SuperAdminGuard → AdminCapabilityGuard)"]
  J --> K["Handler: ScopeService checks → bus.request"]
  K --> L["AuditInterceptor (global)"]
```

- **`ContextMiddleware`** verifies the token. A token that's invalid, revoked
  or stale, or whose fingerprint mismatches, is **silently ignored**: the
  request continues anonymously, and the route's `AuthGuard` then answers 401.
  A valid token whose `tenantId` differs from `req.tenantCode` gets a 403
  (subdomain guard), except on the login paths.
- **`DeletedTenantGuard`** is the only globally registered guard. It lets
  through anonymous requests and super admins, and blocks members of a
  soft-deleted tenant.
- **`AuthGuard` is NOT global.** Each controller opts in with
  `@UseGuards(AuthGuard, …)`. Of the 62 controllers, 57 reference an auth
  guard. The 5 that don't are public by nature: `sso.controller`,
  `public-programs.controller`, `pre-enroll.controller`, `metrics.controller`
  and `public-branding.controller`. A new controller without `@UseGuards` is
  therefore **public by default**. Inside guarded controllers, individual
  routes opt out with `@Public()`.

## Authorization layers

Applied in this order on a typical tenant route
(`@UseGuards(AuthGuard, FeatureGuard, RolesGuard)`):

### 1. `AuthGuard`: is there a valid session?

`req.user` must be set (by `ContextMiddleware`), unless the route is
`@Public()`. Optionally refuses unverified emails
(`EMAIL_VERIFICATION_ENFORCED`, `ADMIN_EMAIL_VERIFICATION_ENFORCED`).

### 2. `FeatureGuard` + `@Feature('key', …)`: tier AND role permission

`auth/feature.guard.ts`. Keys from the handler and the controller are
**merged** (`getAllAndMerge`) and **all** must pass.

1. **Subscription tier:** `core.checkFeature(tenantId, key)`, backed by
   `FEATURES_MAP` / `TIER_LIMITS` in `packages/contracts/src/subscription.ts`.
   Refused → 403 "Upgrade your subscription…".
2. **Role permission:** skipped for `Admin` and for roles whose permissions
   are `null`. Otherwise `GET/HEAD/OPTIONS` need the key in `view`, and any
   other method needs it in `write`.

### 3. `RolesGuard` + `@Roles('Admin', 'Manager')`: hard allow-list

`auth/roles.guard.ts`. Only when the route declares `@Roles`. Compares the
JWT `role`.

### 4. `ScopeService`: row-level scoping (inside the handler)

`apps/gateway/src/scope/scope.service.ts`. Teacher, Student and Parent are
**automatically** scoped. Admin, Manager and custom roles are not.

- `resolve()` matches the JWT **email** to a teacher/student/parent record
  over the bus. It is fail-closed: no match means empty id sets.
- A teacher has **class authority** (the classes and courses they teach). A
  student or parent has **student authority** only.
- Controllers filter lists and assert single rows with helpers such as
  `filterByStudent`, `assertClass`, `assertStudent`, `assertCourse`,
  `assertTeacher`, `assertNotScoped`, `assertMayWrite`,
  `assertEnrolledClass`, `assertNoTeacherMoney`.

Scoping is **per-controller code**, not a guard, so a new endpoint is
unscoped until its handler calls the helpers.

### Platform (backoffice) routes

`apps/gateway/src/admin/*` controllers use:

- **`SuperAdminGuard`:** requires `isSuperAdmin === true` in the token.
  Optional hardening: `ADMIN_REQUIRE_MFA`, `ADMIN_IP_ALLOWLIST`.
- **`AdminCapabilityGuard` + `@AdminCapability('cms' | …)`:** reads the
  caller's `admin_profile` **from the database on each request** (not from
  the token). `NULL` = unrestricted.

`isSuperAdmin` is never set by any API. It is set manually with
`npm run bootstrap:super-admin -- <email>`.

## Audit

`AuditInterceptor` (global) records successful mutating tenant requests
through the `audit` plugin, fire-and-forget. It skips paths starting with
`/auth`, `/audit`, `/errors`, `/health`, `/feedback`, `/admin`, `/leads`,
`/public`. Platform actions are written by core into
`control_plane.super_admin_audit` instead.

## Frontend mirror (not a security boundary)

The SPA hides what the user can't use: `useSubscription().hasFeature()`
for view, `canWrite()` for write, `useStaffWrite()` for role + write. These
mirror the gateway checks for UX only. The gateway guards are the
enforcement.

## Documented / future intent (not current reality)

- Redis-backed token revocation: mentioned in `token-blacklist.service.ts`,
  not implemented.
- Rate limiting, MFA enforcement, session fingerprinting and email
  verification enforcement are implemented but **opt-in** by environment
  variable. Their defaults are off.
