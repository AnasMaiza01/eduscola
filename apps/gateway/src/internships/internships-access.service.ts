import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { CallerScope, ScopeService } from '../scope/scope.service';
import { StagesPolicy } from './stages-policy.service';
import { decideCapacity, type CapacityPermissions, type InternshipCapacity } from './stages-capacity';

export type { InternshipCapacity, CapacityPermissions } from './stages-capacity';

/**
 * Shared by the internships controllers: the bus call, the error mapping, the
 * acting user, and WHO may touch a given internship. The plugin trusts the
 * gateway, so every mutating route names its callers through `assertMay` —
 * holding the `internships` write permission only gets a request this far.
 */
@Injectable()
export class InternshipsAccess {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    readonly policy: StagesPolicy,
  ) {}

  /** Who is acting — from the verified session, so a body can never claim to be someone else. */
  actor() {
    const c = this.context.get();
    // While an admin views the app as this user, the admin is named too (QA M11).
    return { id: c.userId ?? null, name: c.email ?? null, role: c.role ?? null, ...(c.impersonatorEmail ? { impersonator: c.impersonatorEmail } : {}) };
  }

  async call(operation: string, payload: Record<string, unknown>): Promise<any> {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'internships',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      // `actor` goes last on purpose: a client-supplied `actor` in the body is overwritten.
      payload: { ...payload, actor: this.actor() },
    });
    if (!res.ok) this.fail(res.error?.message ?? `${operation} failed`);
    return res.payload as any;
  }

  /** Best-effort call to another plugin (payload or {} on failure). */
  async cross(targetPlugin: string, operation: string, payload: Record<string, unknown>): Promise<any> {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin, operation, version: 1, tenantId: ctx.tenantId, source: 'gateway', correlationId: ctx.correlationId, payload,
    });
    return res.ok ? (res.payload ?? {}) : {};
  }

  fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    // The plugin is switched off for this school (PLUGIN_DISABLED): the module does not exist here.
    if (/^internships not enabled for /.test(msg)) throw new NotFoundException('the internships module is not enabled for this school');
    if (/^quota reached|already (pending|validated|rejected|locked|requested|scheduled|submitted)|is already/.test(msg)) throw new ConflictException(msg);
    if (msg.includes('invalid or expired') || msg.includes('already used') || msg.includes('purpose mismatch')) throw new BadRequestException(msg);
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('must be')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

  resolveScope(): Promise<CallerScope> {
    return this.scope.resolve();
  }

  /** Is the caller (a teacher) sitting on this internship's jury? */
  async isJury(scope: CallerScope, internshipId: string): Promise<boolean> {
    if (scope.kind !== 'teacher' || !scope.teacherId) return false;
    const { internshipIds } = await this.call('pfe.jury.internships', { teacherId: scope.teacherId });
    return ((internshipIds as string[]) ?? []).map(String).includes(String(internshipId));
  }

  /**
   * May the caller act on this stage, in one of these capacities? Each capacity
   * is a PERMISSION (the route may name a more specific one) plus a RELATION:
   * `staff` = a management permission on a stage the caller can see; `student` =
   * the owner; `supervisor` = the assigned teacher; `company` = the company
   * supervisor named on it; `jury` = a teacher on its PV. Everything else fails
   * closed; a stage the caller cannot see is a 404.
   */
  async assertMay(scope: CallerScope, internship: any, who: InternshipCapacity[], perms: CapacityPermissions = {}): Promise<void> {
    const owns = this.scope.ownsInternship(scope, internship);
    // QA L12: a company supervisor acts only on a file whose company the office verified; the
    // fallback (an e-mail typed by the student, not verified yet) is read-only.
    if (scope.kind === 'company' && owns && who.includes('company') && this.companyReadOnly(scope, internship.id)) {
      throw new ForbiddenException('the company of this internship is not verified yet: you can read the file, not act on it');
    }
    // Juror lookup only when it can matter: a jury route, or to tell 404 from 403.
    const jury = scope.kind === 'teacher' && (who.includes('jury') || !owns) ? await this.isJury(scope, internship.id) : false;
    const kind = scope.kind === 'teacher' || scope.kind === 'student' || scope.kind === 'parent' || scope.kind === 'company' ? scope.kind : null;
    const verdict = decideCapacity({ kind, scoped: scope.scoped, owns, jury, held: await this.policy.permissionsFor(), who, perms });
    if (verdict === 'ok') return;
    if (verdict === 'not_found') throw new NotFoundException('internship not found');
    throw new ForbiddenException('your role may not perform this action on this internship');
  }

  /** Load the stage and make sure the caller may SEE it (a scoped caller gets a 404 for anyone else's). */
  async owned(id: string, opts: { jury?: boolean } = {}): Promise<any> {
    const res = await this.call('getById', { id });
    const internship = res?.internship;
    if (!internship) throw new NotFoundException('internship not found');
    const scope = await this.scope.resolve();
    if (scope.scoped && !this.scope.ownsInternship(scope, internship) && !(opts.jury && (await this.isJury(scope, internship.id)))) {
      throw new NotFoundException('internship not found');
    }
    if (this.companyReadOnly(scope, internship.id)) await this.logFallbackAccess(scope, [String(internship.id)], 'open');
    return internship;
  }

  /** The file is one a company supervisor reaches only through the unverified fallback (QA L12). */
  companyReadOnly(scope: CallerScope, internshipId: unknown): boolean {
    return scope.kind === 'company' && !!scope.companyReadOnlyIds?.has(String(internshipId));
  }

  /**
   * Every read through the fallback is recorded (who, which files, what): the office sees who still
   * relies on an unverified e-mail and verifies those files. Best-effort: a failed log never blocks the read.
   */
  async logFallbackAccess(scope: CallerScope, internshipIds: string[], action: string): Promise<void> {
    const ids = internshipIds.filter((id) => this.companyReadOnly(scope, id));
    if (!ids.length || !scope.email) return;
    await this.call('pfe.company.fallbackAccess', { email: scope.email, internshipIds: ids, action }).catch(() => undefined);
  }
}
