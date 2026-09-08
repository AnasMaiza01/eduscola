import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import {
  MessageAudienceKind,
  MessageAudienceOption,
  TARGETED_AUDIENCE_KINDS,
} from '@eduscola/contracts';
import { CallerScope, ScopeService } from '../scope/scope.service';

/** One resolved addressee. */
export interface AudienceMember {
  email: string;
  name: string | null;
}

/**
 * Turning "this class" / "every parent of this programme" into concrete
 * mailboxes.
 *
 * Lives in the gateway, not the messages plugin, for the same reason the
 * compose directory does: the answer is assembled from OTHER plugins
 * (students, parents, teachers, classes, programs), and a plugin may not reach
 * into another plugin's tables. The messages plugin is handed a finished list
 * and stays a mailbox.
 *
 * WHO MAY ADDRESS WHAT is decided here too, and it is the part worth being
 * careful about. A mailbox that lets anyone write to everyone is a megaphone:
 *   - tenant-wide audiences (all teachers / students / parents) are
 *     Admin/Manager only;
 *   - a Teacher may address a class they actually teach, and its parents, and
 *     nothing else — enforced through ScopeService, which already knows which
 *     classes are theirs, rather than a second notion of ownership here;
 *   - Student and Parent never reach this service at all (the controller's
 *     @Roles keeps them out), because "reply to your teacher" is a 1:1 message
 *     and broadcasting is not a thing a student should be able to do.
 */
@Injectable()
export class AudienceService {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  /** Best-effort bus read: a disabled/absent plugin yields nothing rather than failing the send. */
  private async ask(plugin: string, operation: string, payload: Record<string, unknown> = {}): Promise<any> {
    const ctx = this.context.get();
    try {
      const res = await this.bus.request({
        targetPlugin: plugin,
        operation,
        version: 1,
        tenantId: ctx.tenantId,
        source: 'gateway',
        correlationId: ctx.correlationId,
        payload,
      });
      return res.ok ? (res.payload as any) : {};
    } catch {
      return {};
    }
  }

  private static readonly TENANT_WIDE: readonly MessageAudienceKind[] = ['all-teachers', 'all-students', 'all-parents'];

  /**
   * Refuse before doing any work: an unauthorised send should not first read a
   * roster. Unscoped callers (Admin/Manager) pass everything; a Teacher is held
   * to their own classes and never to a tenant-wide audience.
   */
  private authorize(scope: CallerScope, kind: MessageAudienceKind, id: string | undefined): void {
    if (!scope.scoped) return;
    if (AudienceService.TENANT_WIDE.includes(kind)) {
      throw new ForbiddenException('Your role may only write to your own classes');
    }
    if (kind === 'program' || kind === 'program-parents') {
      throw new ForbiddenException('Only an administrator may write to a whole programme');
    }
    // class / class-parents — assertClass answers 404 for a class that is not
    // theirs, deliberately: whether that class exists is not their business.
    this.scope.assertClass(scope, id);
  }

  private async studentsOf(kind: MessageAudienceKind, id: string | undefined): Promise<any[]> {
    // A class audience reads the ROSTER, not `students.list { classId }`: the
    // roster lives in classes__class_student, while the student row's own
    // class_id is only how COHORT tenants express membership. `getStudents`
    // already reconciles both (see the cohort fallback in the classes plugin),
    // and is the same source ScopeService uses to decide which students are a
    // teacher's — so who receives the message matches who the teacher may
    // address, by construction.
    if (kind === 'class' || kind === 'class-parents') return (await this.ask('classes', 'getStudents', { id }))?.students ?? [];
    // Programme membership IS a student attribute, so that one is a plain filter.
    if (kind === 'program' || kind === 'program-parents') return (await this.ask('students', 'list', { programId: id }))?.students ?? [];
    return (await this.ask('students', 'list', {}))?.students ?? [];
  }

  /** The parents of a set of students, de-duplicated (siblings share parents). */
  private async parentsOf(students: any[]): Promise<AudienceMember[]> {
    const out = new Map<string, AudienceMember>();
    for (const s of students) {
      const { parents } = await this.ask('parents', 'getParentsForStudent', { studentId: String(s.id) });
      for (const p of (parents as any[]) ?? []) {
        const email = String(p?.email ?? '').trim().toLowerCase();
        if (email && !out.has(email)) out.set(email, { email, name: p?.name ?? null });
      }
    }
    return [...out.values()];
  }

  private static members(rows: any[]): AudienceMember[] {
    const out = new Map<string, AudienceMember>();
    for (const r of rows ?? []) {
      const email = String(r?.email ?? '').trim().toLowerCase();
      if (email && !out.has(email)) out.set(email, { email, name: r?.name ?? null });
    }
    return [...out.values()];
  }

  /** A human label for the sender's "Sent" list — the class/programme name, not its id. */
  private async labelFor(kind: MessageAudienceKind, id: string | undefined): Promise<string> {
    if (kind === 'all-teachers') return 'Tous les enseignants';
    if (kind === 'all-students') return 'Tous les étudiants';
    if (kind === 'all-parents') return 'Tous les parents';
    const isClass = kind === 'class' || kind === 'class-parents';
    const payload = isClass
      ? await this.ask('classes', 'getById', { id })
      : await this.ask('programs', 'getById', { id });
    const name = String((isClass ? payload?.class?.name : payload?.program?.name) ?? '').trim() || `#${id}`;
    return kind === 'class' ? `Classe ${name}`
      : kind === 'class-parents' ? `Parents — classe ${name}`
      : kind === 'program' ? `Filière ${name}`
      : `Parents — filière ${name}`;
  }

  /** Resolve an audience to its members, after checking the caller may address it. */
  async resolve(kind: MessageAudienceKind, id: string | undefined): Promise<{ label: string; members: AudienceMember[] }> {
    if (TARGETED_AUDIENCE_KINDS.includes(kind) && !id) {
      throw new BadRequestException('audienceId is required for this audience');
    }
    const scope = await this.scope.resolve();
    this.authorize(scope, kind, id);

    const label = await this.labelFor(kind, id);
    if (kind === 'all-teachers') return { label, members: AudienceService.members((await this.ask('teachers', 'list'))?.teachers) };
    if (kind === 'all-parents') return { label, members: AudienceService.members((await this.ask('parents', 'list'))?.parents) };

    const students = await this.studentsOf(kind, id);
    const wantsParents = kind === 'class-parents' || kind === 'program-parents';
    return { label, members: wantsParents ? await this.parentsOf(students) : AudienceService.members(students) };
  }

  /**
   * The audiences the CALLER may pick from — the compose screen must not offer
   * a group the send would then refuse.
   */
  async optionsFor(): Promise<MessageAudienceOption[]> {
    const scope = await this.scope.resolve();
    const options: MessageAudienceOption[] = [];

    const { classes } = await this.ask('classes', 'list');
    for (const c of (classes as any[]) ?? []) {
      if (scope.scoped && !this.scope.ownsClass(scope, c.id)) continue;
      options.push({ kind: 'class', id: String(c.id), label: `Classe ${c.name}` });
      options.push({ kind: 'class-parents', id: String(c.id), label: `Parents — classe ${c.name}` });
    }
    if (scope.scoped) return options; // a Teacher gets their classes and nothing wider

    const { programs } = await this.ask('programs', 'list');
    for (const p of (programs as any[]) ?? []) {
      options.push({ kind: 'program', id: String(p.id), label: `Filière ${p.name}` });
      options.push({ kind: 'program-parents', id: String(p.id), label: `Parents — filière ${p.name}` });
    }
    options.push({ kind: 'all-teachers', id: null, label: 'Tous les enseignants' });
    options.push({ kind: 'all-students', id: null, label: 'Tous les étudiants' });
    options.push({ kind: 'all-parents', id: null, label: 'Tous les parents' });
    return options;
  }
}
