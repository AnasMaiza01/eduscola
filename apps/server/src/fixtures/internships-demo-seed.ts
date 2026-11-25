/* eslint-disable no-console */
/**
 * TEST-ONLY demo seed for the internships / PFE module, used by
 * `internships-pfe-tenants.e2e.ts`. It builds an iTeam-like school on a
 * THROWAWAY e2e tenant — never on a real one — entirely through the HTTP API:
 * 1 admin, 3 teachers, 5 students at different stages, 1 company supervisor.
 *
 * Every name, e-mail and figure below is invented. Nothing here is imported by
 * production code, and the module itself contains no tenant-specific rule: the
 * school-specific values are set through the regular settings API, as a real
 * school's administrator would.
 */

export type Send = (method: string, path: string, tok?: string, body?: unknown) => Promise<{ status: number; ok: boolean; body: any }>;

export interface DemoSeed {
  typeId: string;
  teachers: Array<{ id: string; email: string; name: string }>;
  students: Array<{ id: string; email: string; name: string; stage: 'draft' | 'submitted' | 'letter' | 'in_progress' | 'completed' }>;
  internships: Record<'draft' | 'submitted' | 'letter' | 'in_progress' | 'completed', string>;
  professional: { email: string };
  letterDocumentId: string | null;
}

const iso = (offsetDays: number): string => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
/** start + n months − 1 day (an n-month stage, both ends inclusive). */
export const endAfterMonths = (start: string, n: number): string => {
  const d = new Date(`${start}T00:00:00Z`);
  const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));
  return new Date(e.getTime() - 86400000).toISOString().slice(0, 10);
};
export const pdf = (label: string): string => Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF`).toString('base64');

export async function seedInternshipsDemo(opts: {
  send: Send;
  /** Mints a JWT for the seeded people (the suite owns the secret). */
  token: (userId: string, email: string, role: string) => string;
  adminToken: string;
  /** A token with no role (the e2e convention for creating people). */
  plainToken: string;
  domain: string;
  run: string;
}): Promise<DemoSeed> {
  const { send, token, adminToken: admin, plainToken: plain, domain, run } = opts;
  const must = async (label: string, p: Promise<{ ok: boolean; status: number; body: any }>) => {
    const r = await p;
    if (!r.ok) throw new Error(`demo seed: ${label} failed (${r.status}) ${JSON.stringify(r.body).slice(0, 300)}`);
    return r.body;
  };

  const type = await must('type', send('POST', '/internships/types', admin, {
    code: `e2e-demo-pfe-${run}`, label: 'PFE (démo)', isDiploma: true, pfeWorkflow: true,
    requiresConvention: true, requiresAcademicSupervisor: true, requiresCompanySupervisor: true,
    requiresLogbook: false, requiresReport: false, requiresDefense: false,
    requiredDocuments: ['demande', 'convention', 'attestation-paiement'], completionDocuments: [],
  }));
  const typeId = String(type.type.id);

  const teachers: DemoSeed['teachers'] = [];
  for (const [i, name] of ['Amal Démo', 'Karim Démo', 'Sana Démo'].entries()) {
    const email = `prof${i + 1}-${run}@${domain}`;
    const t = await must('teacher', send('POST', '/teachers', plain, { name, email }));
    teachers.push({ id: String(t.teacher.id), email, name });
  }
  const stages = ['draft', 'submitted', 'letter', 'in_progress', 'completed'] as const;
  const students: DemoSeed['students'] = [];
  for (const [i, stage] of stages.entries()) {
    const email = `etu${i + 1}-${run}@${domain}`;
    const name = `Étudiant${i + 1} Démo`;
    const s = await must('student', send('POST', '/students', plain, { name, email, specialization: i % 2 ? 'Réseaux' : 'Génie logiciel' }));
    students.push({ id: String(s.student.id), email, name, stage });
  }
  const professional = { email: `encadrant-${run}@entreprise-demo.test` };
  const supervisor = { firstName: 'Nadia', lastName: 'Encadrante', email: professional.email, phone: '+000 00 000 000', position: 'Cheffe de projet' };
  const stu = (k: (typeof stages)[number]) => students.find((s) => s.stage === k)!;
  const stuTok = (k: (typeof stages)[number]) => token(`demo-${k}-${run}`, stu(k).email, 'Student');
  const internships = {} as DemoSeed['internships'];

  // 1. A draft: the student started a dossier.
  const futureStart = iso(20);
  const d1 = await must('declare draft', send('POST', '/internships/declare', stuTok('draft'), { typeId, company: 'Entreprise Démo', subject: 'Portail interne', startDate: futureStart, endDate: endAfterMonths(futureStart, 4) }));
  internships.draft = String(d1.internship.id);

  // 2. Submitted, paperwork uploaded and waiting for review.
  const d2 = await must('declare submitted', send('POST', '/internships/declare', stuTok('submitted'), { typeId, company: 'Entreprise Démo', subject: 'Application mobile', startDate: futureStart, endDate: endAfterMonths(futureStart, 5) }));
  internships.submitted = String(d2.internship.id);
  await must('form', send('PUT', `/internships/${internships.submitted}/pfe-form`, stuTok('submitted'), {
    company: 'Entreprise Démo', subject: 'Application mobile', startDate: futureStart, endDate: endAfterMonths(futureStart, 5), companySupervisor: supervisor,
  }));
  await must('submit', send('POST', `/internships/${internships.submitted}/transition`, stuTok('submitted'), { status: 'submitted' }));
  for (const k of ['demande', 'convention', 'attestation-paiement']) {
    await must(`upload ${k}`, send('POST', `/internships/${internships.submitted}/documents`, stuTok('submitted'), { kind: k, filename: `${k}.pdf`, base64: pdf(`${k}-2`) }));
  }

  // 3–5. Approved by staff, paperwork validated → letter, supervisor validated, company account.
  const staffStage = async (k: 'letter' | 'in_progress' | 'completed', start: string, teacher: number) => {
    // A staff file goes through validation (QA L6): created with its supervisor contact, then approved.
    // A stage that began two months ago is outside the 30-day window: the office overrides, in writing.
    const c = await must(`create ${k}`, send('POST', '/internships', admin, {
      studentId: stu(k).id, typeId, company: 'Entreprise Démo', subject: `Sujet ${k}`, startDate: start, endDate: endAfterMonths(start, 4),
      professionalSupervisorFirstName: supervisor.firstName, professionalSupervisorLastName: supervisor.lastName,
      professionalSupervisorEmail: supervisor.email, professionalSupervisorPhone: supervisor.phone,
      ...(start < iso(-30) ? { override: true, overrideReason: 'démo : stage commencé il y a deux mois' } : {}),
    }));
    const id = String(c.internship.id);
    await must(`approve ${k}`, send('POST', `/internships/${id}/transition`, admin, { status: 'approved' }));
    // QA L12: the office verifies the company and its supervisor, who may then act on the file.
    await must(`verify company ${k}`, send('POST', `/internships/${id}/company/verify`, admin, { legalRepresentative: 'M. Directeur Démo', address: '1 avenue Démo, Tunis' }));
    for (const doc of ['demande', 'convention', 'attestation-paiement']) {
      await must(`staff upload ${doc}`, send('POST', `/internships/${id}/documents`, admin, { kind: doc, filename: `${doc}.pdf`, base64: pdf(`${doc}-${k}`) }));
    }
    const req = await must('proposal', send('POST', `/internships/${id}/supervision-requests`, admin, { teacherId: teachers[teacher].id }));
    await must('validate proposal', send('POST', `/internships/supervision-requests/${req.request.id}/decide`, admin, { decision: 'validated' }));
    return id;
  };
  internships.letter = await staffStage('letter', futureStart, 0);
  const past = iso(-60);
  internships.in_progress = await staffStage('in_progress', past, 1);
  internships.completed = await staffStage('completed', past, 2);

  const companyTok = token(`demo-pro-${run}`, professional.email, 'Company supervisor');
  for (const k of ['in_progress', 'completed'] as const) {
    await must(`start ${k}`, send('POST', `/internships/${internships[k]}/transition`, admin, { status: 'in-progress' }));
    const task = await must('task', send('POST', `/internships/${internships[k]}/milestones`, stuTok(k), { title: 'Conception', weight: 2 }));
    await must('task 2', send('POST', `/internships/${internships[k]}/milestones`, stuTok(k), { title: 'Réalisation', weight: 2 }));
    await must('validate task', send('POST', `/internships/${internships[k]}/milestones/${task.milestone.id}/validate`, companyTok, {}));
    // Leave the LAST working day empty, so the daily reminder has something to remind.
    let lastWorking = '';
    for (let off = 1; !lastWorking; off++) { const d = iso(-off); const w = new Date(`${d}T00:00:00Z`).getUTCDay(); if (w !== 0 && w !== 6) lastWorking = d; }
    let written = 0;
    for (let off = 1; written < 3 && off < 20; off++) {
      const day = iso(-off);
      const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
      if (wd === 0 || wd === 6 || day === lastWorking) continue;
      await must('journal', send('POST', `/internships/${internships[k]}/journal`, stuTok(k), { entryDate: day, tasks: `Travaux du ${day}`, workMode: 'on_site' }));
      written++;
    }
  }
  // 5. Completed and graded: final defense, three jurors (the default minimum), PV validated.
  const done = internships.completed;
  await must('complete', send('POST', `/internships/${done}/transition`, admin, { status: 'completed' }));
  await must('final defense', send('POST', `/internships/${done}/defenses/final`, admin, {
    scheduledAt: `${iso(-1)}T09:00:00Z`, location: 'Salle démo', jury: [{ teacherId: teachers[0].id, role: 'president' }, { teacherId: teachers[1].id, role: 'rapporteur' }, { teacherId: teachers[2].id, role: 'member' }],
  }));
  for (const [i, t] of teachers.entries()) {
    await must('pv row', send('PUT', `/internships/${done}/pv/my-row`, token(`demo-t${i}-${run}`, t.email, 'Teacher'), { scores: { technical: 14 + i * 2 }, submit: true }));
  }
  await must('lock pv', send('POST', `/internships/${done}/pv/lock`, admin, {}));

  const letter = await send('GET', `/internships/${internships.letter}/pfe`, admin);
  return { typeId, teachers, students, internships, professional, letterDocumentId: letter.body?.pfe?.letterDocumentId ?? null };
}
