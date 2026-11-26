import { BadRequestException, Injectable } from '@nestjs/common';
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
    return {
      schoolName: (tenant as any)?.name ?? this.tenantId(),
      logoDataUri: logoDataUriFor(tenant as any),
      color: ((tenant as any)?.primary_color as string | null | undefined) ?? null,
    };
  }

  /** The school's template (or the default) for `event`, in its language and colours, filled and sent. Never throws. */
  async mail(event: InternshipMailEvent, to: string | null | undefined, vars: InternshipMailVars): Promise<boolean> {
    if (!to) return false;
    try {
      const settings = await this.settings();
      const { schoolName, color } = await this.header();
      const tpl = pickInternshipMailTemplate(settings, event);
      const m = renderInternshipMail(tpl, { school: schoolName, appUrl: tenantAppUrl(this.tenantId()), ...vars }, { schoolName, color });
      return await this.core.sendMail({ to, subject: m.subject, text: m.text, html: m.html, schoolCode: this.tenantId(), lang: settings.mail.defaultLang });
    } catch {
      return false;
    }
  }

  /** Words for the mail placeholders, in the school's mail language (the templates are per language). */
  async words(): Promise<Record<'validated' | 'rejected' | 'accepted' | 'midTerm' | 'final', string>> {
    const fr = (await this.settings().catch(() => null))?.mail.defaultLang !== 'en';
    return fr
      ? { validated: 'validé', rejected: 'refusé', accepted: 'acceptée', midTerm: 'de suivi', final: 'finale' }
      : { validated: 'validated', rejected: 'rejected', accepted: 'accepted', midTerm: 'follow-up', final: 'final' };
  }

  /**
   * An in-app notification to the people whose role validates documents in this
   * school (letter to regenerate, a document to review…). Best-effort; never throws.
   */
  async notifyStaff(internshipId: string, what: 'letter_stale' | 'report_filed' | 'document_filed', studentName?: string | null, document?: { label?: string | null; labelEn?: string | null }): Promise<void> {
    const users = await this.core.listUsers(this.tenantId()).catch(() => []);
    const holders = await this.access.policy.roleNamesHolding('stages.documents.validate').catch(() => new Set<string>());
    const emails = [...new Set(users.filter((u) => u.role && holders.has(u.role)).map((u) => u.email).filter((e) => /@/.test(e)))];
    if (!emails.length) return;
    // In the school's language, like the students' notifications (QA T1).
    const fr = (await this.settings().catch(() => null))?.mail.defaultLang !== 'en';
    const who = studentName?.trim() || null;
    const doc = String((fr ? document?.label : document?.labelEn || document?.label) ?? '').trim().slice(0, 120) || null;
    const text = {
      letter_stale: fr
        ? { title: 'Lettre d’affectation à régénérer', message: `Un document validé du stage n° ${internshipId} a été remplacé : vérifiez la nouvelle version, la lettre d’affectation sera ensuite régénérée.` }
        : { title: 'Assignment letter to regenerate', message: `A validated document of internship #${internshipId} was replaced: review the new version, the assignment letter will then be regenerated.` },
      // The final report reaches the office's queue and its bell (QA M5).
      report_filed: fr
        ? { title: 'Rapport final déposé', message: `${who ?? 'Un étudiant'} a déposé son rapport final (stage n° ${internshipId}) : la soutenance finale peut être programmée.` }
        : { title: 'Final report filed', message: `${who ?? 'A student'} filed their final report (internship #${internshipId}): the final defense can be scheduled.` },
      // A student's document waiting for review reaches the validators' bell, not only the queue (feedback #669).
      document_filed: fr
        ? { title: 'Document à valider', message: `${who ?? 'Un étudiant'} a déposé ${doc ? `« ${doc} »` : 'un document'} (stage n° ${internshipId}) : il attend votre validation.` }
        : { title: 'Document to review', message: `${who ?? 'A student'} uploaded ${doc ? `"${doc}"` : 'a document'} (internship #${internshipId}): it is waiting for your review.` },
    }[what];
    const link = what === 'document_filed' ? `/dashboard/internships/validations/files/${encodeURIComponent(internshipId)}` : '/dashboard/internships';
    await this.access.cross('notifications', 'notifyMany', {
      entries: emails.slice(0, 500).map((userEmail) => ({ userEmail, kind: 'internship.update', title: text.title, message: text.message, link })),
    });
  }

  /**
   * A student proposed a supervisor: an in-app notification to that teacher (for
   * information: only the administration decides) and to the staff who validate
   * supervisions. In the school's mail language; best-effort, never throws.
   */
  async notifySupervisionProposal(request: { teacherId: string; studentName: string | null }, internship: { subject?: string | null }): Promise<void> {
    try {
      const settings = await this.settings();
      const fr = settings.mail.defaultLang !== 'en';
      const student = request.studentName ?? (fr ? 'Un étudiant' : 'A student');
      const subject = internship.subject ? ` « ${internship.subject} »` : '';
      const teacher = await this.teacherContact(request.teacherId).catch(() => ({ name: null, email: null }));
      const entries: Array<{ userEmail: string; kind: string; title: string; message: string; link: string }> = [];
      if (teacher.email && /@/.test(teacher.email)) {
        entries.push({
          userEmail: teacher.email, kind: 'internship.update',
          title: fr ? 'Demande d’encadrement' : 'Supervision request',
          message: fr
            ? `${student} vous propose comme encadrant académique du stage${subject}. L’administration valide l’affectation.`
            : `${student} proposes you as academic supervisor of the internship${subject}. The administration validates the assignment.`,
          link: '/dashboard/internships/supervision',
        });
      }
      const users = await this.core.listUsers(this.tenantId()).catch(() => []);
      const holders = await this.access.policy.roleNamesHolding('stages.encadrement.validate').catch(() => new Set<string>());
      const teacherEmail = (teacher.email ?? '').toLowerCase();
      for (const email of new Set(users.filter((u) => u.role && holders.has(u.role)).map((u) => u.email).filter((e) => /@/.test(e)))) {
        if (email.toLowerCase() === teacherEmail) continue;
        entries.push({
          userEmail: email, kind: 'internship.update',
          title: fr ? 'Nouvelle demande d’encadrement' : 'New supervision request',
          message: fr
            ? `${student} propose ${teacher.name ?? 'un enseignant'} comme encadrant académique du stage${subject}.`
            : `${student} proposes ${teacher.name ?? 'a teacher'} as academic supervisor of the internship${subject}.`,
          link: '/dashboard/internships',
        });
      }
      if (entries.length) await this.access.cross('notifications', 'notifyMany', { entries: entries.slice(0, 500) });
    } catch {
      // A missed notification never fails the proposal itself.
    }
  }

  /**
   * The office's word to the student from the file's Actions (a problem to fix, or the cancellation):
   * an e-mail in the school's mail language, and — for a problem, which changes no status, so no
   * status notification follows — an in-app notification too. Best-effort; never throws.
   */
  async tellStudent(event: 'problem_reported' | 'internship_cancelled', internship: { studentId: string; subject?: string | null }, message: string, notify: boolean): Promise<void> {
    try {
      const student = await this.studentContact(String(internship.studentId));
      if (!student.email) return;
      if (notify) {
        const fr = (await this.settings().catch(() => null))?.mail.defaultLang !== 'en';
        await this.access.cross('notifications', 'notifyMany', {
          entries: [{
            userEmail: student.email, kind: 'internship.status',
            title: fr ? 'Un problème sur votre dossier de stage' : 'A problem with your internship file',
            message: message.slice(0, 500),
            link: '/dashboard/internships',
          }],
        });
      }
      await this.mail(event, student.email, { studentName: student.name ?? '', subject: internship.subject ?? '', reason: message });
    } catch {
      // A missed notification never undoes what the office did.
    }
  }

  /**
   * QA L11: the company supervisor's e-mail is never a student account of this school (the plugin
   * also refuses any student record's e-mail). The role is read for THIS school's membership.
   */
  async assertSupervisorNotStudentAccount(email: unknown): Promise<void> {
    const e = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!e) return;
    const tenantId = this.context.get().tenantId;
    const user = await this.core.getUserByEmail(e);
    if (!user || !tenantId) return;
    const member = await this.core.getUserForTenant(String(user.id), tenantId);
    if (member?.role === 'Student') throw new BadRequestException('the company supervisor e-mail belongs to a student account');
  }

  /** The student is told each decision on a document, in the school's mail language. */
  async mailDocumentReviewed(studentId: string, kind: string, decision: string, reason: string): Promise<void> {
    const settings = await this.settings();
    const en = settings.mail.defaultLang === 'en';
    const { documentType } = await this.access.call('pfe.docTypes.get', { code: kind }).catch(() => ({ documentType: null }));
    const documentName = (en ? documentType?.labelEn : null) || documentType?.label || kind;
    const w = await this.words();
    const student = await this.studentContact(studentId);
    await this.mail('document_reviewed', student.email, {
      studentName: student.name ?? '', documentName, decision: decision === 'validated' ? w.validated : w.rejected, reason,
    });
  }

  /** The student and every jury member hear of a scheduled defense: date, room or link. */
  async mailDefenseScheduled(internship: any, defense: any): Promise<void> {
    if (!defense?.scheduledAt) return;
    const settings = await this.settings();
    const en = settings.mail.defaultLang === 'en';
    const tz = settings.mail.timeZone || 'UTC';
    let date: string;
    try {
      date = `${new Intl.DateTimeFormat(en ? 'en-GB' : 'fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: tz }).format(new Date(defense.scheduledAt))} (${tz})`;
    } catch {
      date = String(defense.scheduledAt);
    }
    const w = await this.words();
    const student = await this.studentContact(internship.studentId);
    const vars: InternshipMailVars = {
      studentName: student.name ?? internship.studentName ?? '', subject: internship.subject, date,
      location: defense.location ?? '—', kind: defense.kind === 'mid_term' ? w.midTerm : w.final,
    };
    await this.mail('defense_scheduled', student.email, { ...vars, recipientName: vars.studentName });
    for (const m of (defense.jury as Array<{ teacherId: string }> | undefined) ?? []) {
      const t = await this.teacherContact(m.teacherId);
      await this.mail('defense_scheduled', t.email, { ...vars, recipientName: t.name ?? '' });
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
    if (state.action === 'none') return state.documentId ? String(state.documentId) : null;
    const settings = await this.settings();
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
      issuedOn: new Date().toISOString().slice(0, 10),
      signatoryName: settings.letter.signatoryName || null,
      signatoryTitle: settings.letter.signatoryTitle || null,
      version: Number(state.versions ?? 0) + 1,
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
      rows: (pv.rows as any[]).map((r) => ({ role: r.role, name: r.teacherName, grade: r.grade, comment: r.comment, technicalGrade: r.technicalGrade ?? null })),
      finalGrade: pv.finalGrade,
      technicalGrade: pv.technicalGrade ?? null,
      gradeMode: pv.gradeMode ?? 'mean',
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
