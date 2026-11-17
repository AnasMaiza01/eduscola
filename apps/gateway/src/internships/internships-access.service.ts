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

/** A capacity in which a caller may act on an internship. */
export type InternshipCapacity = 'staff' | 'student' | 'supervisor' | 'company' | 'jury';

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
  ) {}

  /** Who is acting — from the verified session, so a body can never claim to be someone else. */
  actor() {
    const c = this.context.get();
    return { id: c.userId ?? null, name: c.email ?? null, role: c.role ?? null };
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

  /** Admin / Manager by NAME (override, locking and configuration are theirs; a custom unscoped role is not). */
  isAdminOrManager(): boolean {
    const role = (this.context.get().role || '').toLowerCase();
    return role === 'admin' || role === 'manager';
  }
  assertAdminOrManager(): void {
    if (!this.isAdminOrManager()) throw new ForbiddenException('only an Admin or a Manager may do this');
  }

  /** Is the caller (a teacher) sitting on this internship's jury? */
  async isJury(scope: CallerScope, internshipId: string): Promise<boolean> {
    if (scope.kind !== 'teacher' || !scope.teacherId) return false;
    const { internshipIds } = await this.call('pfe.jury.internships', { teacherId: scope.teacherId });
    return ((internshipIds as string[]) ?? []).map(String).includes(String(internshipId));
  }

  /**
   * May the caller act on this stage, in one of these capacities? `staff` = any
   * unscoped role; `student` = the owner; `supervisor` = the assigned teacher;
   * `company` = the company supervisor named on it; `jury` = a teacher on its PV.
   * Every other combination fails closed; a stage the caller cannot see is a 404.
   */
  async assertMay(scope: CallerScope, internship: any, who: InternshipCapacity[]): Promise<void> {
    if (!scope.scoped) {
      if (who.includes('staff')) return;
    } else if (scope.kind === 'student' && who.includes('student')) {
      if (this.scope.ownsInternship(scope, internship)) return;
    } else if (scope.kind === 'teacher' && who.includes('supervisor') && this.scope.ownsInternship(scope, internship)) {
      return;
    } else if (scope.kind === 'company' && who.includes('company')) {
      if (this.scope.ownsInternship(scope, internship)) return;
    }
    if (scope.kind === 'teacher' && who.includes('jury') && (await this.isJury(scope, internship.id))) return;
    if (scope.scoped && !this.scope.ownsInternship(scope, internship) && !(await this.isJury(scope, internship.id))) {
      throw new NotFoundException('internship not found');
    }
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
    return internship;
  }
}
