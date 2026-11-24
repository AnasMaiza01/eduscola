/**
 * The ambient request/execution context propagated end-to-end (HTTP → services
 * → event handlers) via AsyncLocalStorage in core. Every log line, query, and
 * emitted message is stamped from here, so a single correlationId can be traced
 * across plugins and tenants.
 */
export interface RequestContext {
  readonly tenantId: string;
  readonly correlationId: string;
  readonly userId?: string;
  /** The authenticated user's email, from the verified JWT (used for identity-scoped access). */
  readonly email?: string | null;
  /** The authenticated user's role name (RBAC), from the verified JWT. */
  readonly role?: string | null;
  /**
   * Set while an admin views the app AS this user (impersonation): the admin's e-mail. Audit trails
   * record who really acted, not only whose session it was (QA M11).
   */
  readonly impersonatorEmail?: string | null;
  /** The id of the message currently being processed (for causation chaining). */
  readonly causationId?: string;
  /**
   * The academic year this unit of work is about (the SPA's X-Academic-Year, or
   * the one carried by a bus message). Picks the per-year schema; absent means
   * the tenant's active year. See docs/architecture/year-schemas.md.
   */
  readonly academicYearId?: string;
}

export class MissingTenantContextError extends Error {
  constructor() {
    super('No tenant context resolved for this operation. Refusing to run un-scoped.');
    this.name = 'MissingTenantContextError';
  }
}
