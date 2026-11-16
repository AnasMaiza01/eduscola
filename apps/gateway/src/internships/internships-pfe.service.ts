import { Injectable } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import {
  COMPANY_SUPERVISOR_PERMISSIONS,
  COMPANY_SUPERVISOR_ROLE,
  InternshipMailEvent,
  InternshipMailVars,
  InternshipSettings,
  normalizeRolePermissions,
  pickInternshipMailTemplate,
  renderInternshipMail,
} from '@eduscola/contracts';
import { randomBytes } from 'crypto';
import { v4 as uuid } from 'uuid';
import { CoreClient } from '../core-client.service';
import { AuthService } from '../auth/auth.service';
import { enrolExistingAccount } from '../auth/enroll-existing-account';
import { tenantAppUrl } from '../auth/tenant-app-url';
import { PdfService, logoDataUriFor } from '../documents/pdf.service';
import { GeneratedDocumentTemplateService } from '../documents/generated-document-template.service';
import { InternshipsAccess } from './internships-access.service';

/**
 * The PFE workflow's side effects that need the gateway: accounts (core), mail
 * (core MailService, the school's templates), and the two generated PDFs.
 * Everything here is idempotent and best-effort where it should be: a mail that
 * fails never undoes the decision it reports.
 */
@Injectable()
export class InternshipsPfeService {
  constructor(
    private readonly access: InternshipsAccess,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
    private readonly auth: AuthService,
    private readonly pdf: PdfService,
    private readonly generatedTemplates: GeneratedDocumentTemplateService,
  ) {}

  private tenantId(): string {
    return this.context.get().tenantId;
  }

  async settings(): Promise<InternshipSettings> {
    return (await this.access.call('pfe.settings.get', {})).settings as InternshipSettings;
  }

  private async header() {
    const tenant = await this.core.getTenantBranding(this.tenantId()).catch(() => null);
    return { schoolName: (tenant as any)?.name ?? this.tenantId(), logoDataUri: logoDataUriFor(tenant as any) };
  }

  /** The school's template (or the default) for `event`, filled and sent. Never throws. */
  async mail(event: InternshipMailEvent, to: string | null | undefined, vars: InternshipMailVars): Promise<boolean> {
    if (!to) return false;
    try {
      const settings = await this.settings();
      const { schoolName } = await this.header();
      const tpl = pickInternshipMailTemplate(settings, event);
      const m = renderInternshipMail(tpl, { school: schoolName, appUrl: tenantAppUrl(this.tenantId()), ...vars });
      return await this.core.sendMail({ to, subject: m.subject, text: m.text, html: m.html, schoolCode: this.tenantId(), lang: settings.mail.defaultLang });
    } catch {
      return false;
    }
  }

  async studentContact(studentId: string): Promise<{ name: string | null; email: string | null; programId: string | null }> {
    const r = await this.access.cross('students', 'getBasics', { ids: [studentId] });
    const s = ((r.students as any[]) ?? [])[0];
    return { name: s?.name ?? null, email: s?.email ?? null, programId: s?.program_id != null ? String(s.program_id) : null };
  }
  async teacherContact(teacherId: string | null | undefined): Promise<{ name: string | null; email: string | null }> {
    if (!teacherId) return { name: null, email: null };
    const r = await this.access.cross('teachers', 'getById', { id: teacherId });
    return { name: r.teacher?.name ?? null, email: r.teacher?.email ?? null };
  }

  /**
   * The company-supervisor role is created on demand and ALWAYS restricted to the
   * internships module: a fresh role row is unrestricted (permissions NULL) until
   * set, and that must never be what an external person signs in with.
   */
  private async ensureCompanyRole(): Promise<void> {
    const tenantId = this.tenantId();
    let role = await this.core.getRoleByName(tenantId, COMPANY_SUPERVISOR_ROLE);
    if (!role) {
      await this.core.createRole(tenantId, COMPANY_SUPERVISOR_ROLE, 'Company (host organisation) internship supervisor');
      role = await this.core.getRoleByName(tenantId, COMPANY_SUPERVISOR_ROLE);
    }
    if (role && normalizeRolePermissions((role as any).permissions) === null) {
      await this.core.updateRole(tenantId, role.id, {
        permissions: { view: [...COMPANY_SUPERVISOR_PERMISSIONS.view], write: [...COMPANY_SUPERVISOR_PERMISSIONS.write] },
      });
    }
  }

  /**
   * Phase 2: after the PFE request is approved, give the company supervisor an
   * account. A NEW account gets an unusable random password and a single-use
   * set-password link (no password ever travels by mail). A KNOWN e-mail is never
   * given a password: from another school it is enrolled here with the company
   * role; already a member here, it keeps its role. Returns null when nothing was due.
   */
  async provisionCompanySupervisor(internshipId: string): Promise<{ created: boolean; linked: boolean; emailed: boolean; keptRole?: string | null } | null> {
    const { pending, linkHours } = await this.access.call('pfe.companyAccount.pending', { internshipId });
    if (!pending) return null;
    const tenantId = this.tenantId();
    const email = String(pending.email).toLowerCase();
    const fullName = [pending.firstName, pending.lastName].filter(Boolean).join(' ') || null;
    await this.ensureCompanyRole();
    const existing = await this.core.getUserByEmail(email);
    const student = await this.studentContact(String(pending.studentId));
    const vars: InternshipMailVars = {
      recipientName: fullName ?? email, studentName: student.name ?? '', company: pending.company, subject: pending.subject, email,
    };
    let userId: string;
    let created = false;
    let keptRole: string | null = null;
    let event: InternshipMailEvent = 'company_supervisor_added';
    if (existing) {
      userId = existing.id;
      if (existing.tenant_id !== tenantId) {
        await enrolExistingAccount(this.core, existing.id, tenantId, COMPANY_SUPERVISOR_ROLE);
      } else {
        const member = await this.core.getUserForTenant(existing.id, tenantId).catch(() => null);
        keptRole = (member as any)?.role ?? null;
      }
    } else {
      userId = uuid();
      await this.core.insertUser(userId, email, await this.auth.hashPassword(randomBytes(32).toString('hex')), tenantId, fullName);
      await this.core.assignRoleByName(tenantId, userId, COMPANY_SUPERVISOR_ROLE);
      created = true;
      event = 'company_supervisor_account';
      vars.link = await this.core.issuePasswordSetupLink(userId, tenantId, tenantAppUrl(tenantId), Number(linkHours) || 72);
      vars.linkHours = String(linkHours ?? 72);
    }
    await this.access.call('pfe.companyAccount.link', { internshipId, userId, created });
    const emailed = await this.mail(event, email, vars);
    return { created, linked: !created, emailed, keptRole };
  }

  /** Phase 1: issue the assignment letter if it is owed (idempotent; the plugin refuses a second one). */
  async ensureAssignmentLetter(internshipId: string): Promise<string | null> {
    const state = await this.access.call('pfe.letter.state', { internshipId });
    if (state.documentId) return String(state.documentId);
    if (!state.due) return null;
    const { internship } = await this.access.call('getById', { id: internshipId });
    const student = await this.studentContact(internship.studentId);
    const programName = student.programId ? ((await this.access.cross('programs', 'getById', { id: student.programId })).program?.name ?? null) : null;
    const data = {
      reference: String(internship.id),
      studentName: internship.studentName ?? student.name ?? '…',
      programName,
      speciality: internship.speciality,
      typeLabel: internship.typeLabel,
      company: internship.company,
      companySupervisorName: internship.professionalSupervisorName,
      companySupervisorPosition: internship.companySupervisorPosition,
      academicSupervisorName: internship.supervisorTeacherName,
      subject: internship.subject,
      startDate: internship.startDate,
      endDate: internship.endDate,
    };
    const header = await this.header();
    const generated = await this.generatedTemplates.render('internship-lettre-affectation', data, header.logoDataUri);
    const buffer = generated?.buffer ?? (await this.pdf.internshipAssignmentLetter(header, data));
    const { documentId, created } = await this.access.call('pfe.letter.store', { internshipId, base64: buffer.toString('base64') });
    if (created) {
      await this.mail('assignment_letter', student.email, { studentName: data.studentName, company: data.company, subject: data.subject });
    }
    return String(documentId);
  }

  /** The PV as a PDF: the stored, locked one once locked; otherwise a draft render (never stored). */
  async renderPv(internshipId: string, pv: any): Promise<Buffer> {
    const { internship } = await this.access.call('getById', { id: internshipId });
    const student = await this.studentContact(internship.studentId);
    const programName = student.programId ? ((await this.access.cross('programs', 'getById', { id: student.programId })).program?.name ?? null) : null;
    const data = {
      studentName: internship.studentName ?? student.name ?? '…',
      programName,
      speciality: internship.speciality,
      company: internship.company,
      subject: internship.subject,
      defenseDate: internship.defenseDate,
      defenseLocation: internship.defenseLocation,
      rows: (pv.rows as any[]).map((r) => ({ role: r.role, name: r.teacherName, grade: r.grade, comment: r.comment })),
      finalGrade: pv.finalGrade,
      lockedAt: pv.lockedAt ? String(pv.lockedAt) : null,
    };
    const header = await this.header();
    const generated = await this.generatedTemplates.render('internship-pv-jury', data, header.logoDataUri);
    return generated?.buffer ?? (await this.pdf.internshipJuryPv(header, data));
  }

  /** Store the locked PV's PDF once and tell the student and the jury. */
  async afterPvLocked(internshipId: string, pv: any): Promise<void> {
    const buffer = await this.renderPv(internshipId, pv);
    const { created } = await this.access.call('pfe.pv.storePdf', { internshipId, base64: buffer.toString('base64') });
    if (!created) return;
    const { internship } = await this.access.call('getById', { id: internshipId });
    const student = await this.studentContact(internship.studentId);
    const vars = { studentName: student.name ?? '', subject: internship.subject, grade: pv.finalGrade != null ? Number(pv.finalGrade).toFixed(2) : '' };
    await this.mail('pv_locked', student.email, { ...vars, recipientName: student.name ?? '' });
    for (const r of pv.rows as any[]) {
      const t = await this.teacherContact(r.teacherId);
      await this.mail('pv_locked', t.email, { ...vars, recipientName: t.name ?? '' });
    }
  }
}
