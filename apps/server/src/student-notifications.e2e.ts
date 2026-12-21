import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, EventBus, Database, DayStartedService } from '@eduscola/core';
import type { PluginModule } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import planningPlugin from '@eduscola/plugin-planning';
import examsPlugin from '@eduscola/plugin-exams';
import gradesPlugin from '@eduscola/plugin-grades';
import deliberationPlugin from '@eduscola/plugin-deliberation';
import paymentsPlugin from '@eduscola/plugin-payments';
import complaintsPlugin from '@eduscola/plugin-complaints';
import materialsPlugin from '@eduscola/plugin-materials';
import internshipsPlugin from '@eduscola/plugin-internships';
import healthPlugin from '@eduscola/plugin-health-internships';
import notificationsPlugin from '@eduscola/plugin-notifications';

/* eslint-disable no-console */
/**
 * What a student is told, and what they are not: every notice is provoked by the REAL operation of
 * the real plugin (never a hand-made event), so a plugin that stops announcing a change fails here.
 *
 * Two classes: Sam and Lea are in A, Tom is in B. A notice for A must never reach Tom.
 * Runs on its own tenant, removed at the end.
 */
@Module({ imports: [PlatformModule] })
class TestCoreModule {}

const TENANT = 'student_notices_e2e';
const SAM = 'sam@notices.test';
const LEA = 'lea@notices.test';
const TOM = 'tom@notices.test';

const results: Array<[string, boolean]> = [];
function check(criterion: string, ok: boolean, detail?: unknown) {
  results.push([criterion, ok]);
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
}
const banner = (t: string) => console.log(`\n▶ ${t}`);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

interface Row { user_email: string; kind: string; title: string; message: string; link: string | null; data: Record<string, any> | null }

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.createApplicationContext(TestCoreModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);
  await app.get(MigrationRunner).runControlPlane();
  await provisioning.deprovisionTenant(TENANT).catch(() => undefined);
  await provisioning.provisionTenant(TENANT, 'Student notices');

  try {
    await repo.updateSubscription(TENANT, 'enterprise');
    const plugins: PluginModule[] = [
      studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, schedulingPlugin, planningPlugin, examsPlugin, gradesPlugin,
      deliberationPlugin, paymentsPlugin, complaintsPlugin, materialsPlugin, internshipsPlugin, healthPlugin, notificationsPlugin,
    ];
    for (const p of plugins) await runtime.register(p);
    for (const p of plugins) {
      await repo.grantEntitlement(TENANT, p.manifest.entitlement);
      await runtime.enableForTenant(TENANT, p.manifest.id);
    }

    const call = async (targetPlugin: string, operation: string, payload: Record<string, unknown>): Promise<any> => {
      const res = await bus.request({ targetPlugin, operation, version: 1, tenantId: TENANT, source: 'e2e', payload });
      if (!res.ok) throw new Error(`${targetPlugin}.${operation}: ${res.error?.message}`);
      return res.payload;
    };
    const rows = () => db.tenantQueryForTenant<Row>(TENANT, 'SELECT user_email, kind, title, message, link, data FROM notifications__notification ORDER BY id');
    const clear = () => db.tenantQueryForTenant(TENANT, 'DELETE FROM notifications__notification');
    const readAll = () => db.tenantQueryForTenant(TENANT, 'UPDATE notifications__notification SET read_at = now()');
    /** The notices of `kind` once there are `n` of them (or what there is after 4 s). */
    const got = async (kind: string, n = 1): Promise<Row[]> => {
      for (let i = 0; ; i++) {
        const found = (await rows()).filter((r) => r.kind === kind);
        if (found.length >= n || i > 80) { await pause(60); return (await rows()).filter((r) => r.kind === kind); }
        await pause(50);
      }
    };
    /** Run `act` on a clean table and give the notices of `kind`. */
    const after = async (kind: string, n: number, act: () => Promise<unknown>) => { await clear(); await act(); return got(kind, n); };
    /** Run `act` and assert that it tells nobody anything. */
    const silent = async (what: string, act: () => Promise<unknown>) => {
      await pause(250);
      await clear();
      await act();
      await pause(350);
      const all = await rows();
      check(`silent: ${what}`, all.length === 0, all);
    };
    const to = (list: Row[]) => list.map((r) => r.user_email).sort().join();
    const CLASS_A = [LEA, SAM].join();

    // ---- fixtures
    const year = (await call('scheduling', 'createYear', { name: '2026/27', startDate: '2026-09-01', endDate: '2027-08-31', active: true })).year;
    const teacher = (await call('teachers', 'create', { name: 'Ada Teacher', email: 'ada@notices.test' })).teacher;
    const course = (await call('courses', 'create', { name: 'Algorithms', code: 'ALG', credits: 3 })).course;
    const other = (await call('courses', 'create', { name: 'Networks', code: 'NET', credits: 3 })).course;
    const mkClass = async (name: string, courseId: string) => (await call('classes', 'create', { courseId, teacherId: teacher.id, name, startDate: '2026-09-01', endDate: '2027-06-30', room: 'R1', capacity: 30 })).class;
    const A = await mkClass('Class A', course.id);
    const B = await mkClass('Class B', other.id);
    const mkStudent = async (name: string, email: string, cls: string) => {
      const s = (await call('students', 'create', { name, email })).student;
      await call('classes', 'enroll', { id: cls, studentId: String(s.id) });
      return String(s.id);
    };
    const sam = await mkStudent('Sam', SAM, A.id);
    const lea = await mkStudent('Lea', LEA, A.id);
    const tom = await mkStudent('Tom', TOM, B.id);
    const room = (await call('scheduling', 'createRoom', { name: 'Amphi 2', capacity: 100 })).room;

    // ------------------------------------------------------------------------------------------
    banner('Exams');
    const exam = (await call('exams', 'create', { classId: A.id, name: 'Midterm', date: inDays(10), startTime: '09:00', endTime: '11:00', coefficient: 1 })).exam;
    let n = await after('exam.changed', 2, () => call('exams', 'update', { id: exam.id, date: inDays(12), startTime: '10:00', endTime: '12:00' }));
    check('an exam moved to another date → its class, and only its class', to(n) === CLASS_A, n);
    check('…with the new date and time as facts, and as text', n[0]?.data?.date === inDays(12) && n[0]?.data?.start === '10:00' && n[0]?.title === 'Exam changed: Midterm' && n[0]?.link === '/dashboard/exams', n[0]);
    n = await after('exam.changed', 2, () => call('exams', 'assignRooms', { assignments: [{ examId: exam.id, roomId: String(room.id) }] }));
    check('an exam given a room → the room name', n.length === 2 && n[0].data?.room === 'Amphi 2', n);
    await call('exams', 'update', { id: exam.id, startTime: '10:30' });
    await pause(400);
    n = await got('exam.changed', 2);
    check('a second change replaces the unread notice instead of stacking', n.length === 2 && n.every((r) => r.data?.start === '10:30'), n);
    await silent('a new coefficient or description', () => call('exams', 'update', { id: exam.id, coefficient: 2, description: 'Bring a calculator' }));
    await silent('the same date and room saved again', () => call('exams', 'update', { id: exam.id, date: inDays(12), roomId: String(room.id) }));
    await silent('new invigilators', () => call('exams', 'assignInvigilators', { examId: exam.id, invigilators: [String(teacher.id)] }));

    n = await after('exam.seat', 2, () => call('exams', 'generateSeating', { examId: exam.id, seed: 7 }));
    check('a seating plan → each student their own seat', to(n) === CLASS_A && new Set(n.map((r) => r.data?.seat)).size === 2, n);

    n = await after('exam.cancelled', 2, () => call('exams', 'update', { id: exam.id, status: 'cancelled' }));
    check('an exam cancelled → its class', to(n) === CLASS_A && n[0].data?.date === inDays(12), n);
    n = await after('exam.changed', 2, () => call('exams', 'update', { id: exam.id, status: 'scheduled' }));
    check('a cancelled exam put back → its class', to(n) === CLASS_A, n);
    n = await after('exam.cancelled', 2, () => call('exams', 'delete', { id: exam.id }));
    check('an exam deleted → its class', to(n) === CLASS_A && n[0].title === 'Exam cancelled: Midterm', n);
    const past = (await call('exams', 'create', { classId: A.id, name: 'Old', date: inDays(-20), startTime: '09:00', endTime: '11:00' })).exam;
    await silent('a past exam corrected, then deleted', async () => {
      await call('exams', 'update', { id: past.id, startTime: '08:00' });
      await call('exams', 'delete', { id: past.id });
    });

    let group: any;
    n = await after('exam.group', 2, async () => { group = (await call('exams', 'createGroupAssignment', { label: 'Oral', classId: A.id, groupCount: 2, startDate: inDays(5) })).assignment; });
    check('exam groups → each student their group', to(n) === CLASS_A && n.map((r) => r.data?.group).sort().join() === '1,2', n);
    const first = group.groups[0];
    n = await after('exam.group', 1, () => call('exams', 'setGroupRoom', { id: group.id, groupId: first.id, roomId: String(room.id) }));
    check('a room for one group → that group only', n.length === 1 && n[0].data?.room === 'Amphi 2' && n[0].data?.group === 1, n);
    const other2 = group.groups[1];
    n = await after('exam.group', 1, () => call('exams', 'moveGroupStudent', { id: group.id, studentId: first.students[0].studentId, groupId: other2.id }));
    check('a student moved to another group → that student only', n.length === 1 && n[0].data?.group === 2, n);

    // ------------------------------------------------------------------------------------------
    banner('Timetable');
    const mkSeance = async (start: string, end: string) => {
      const r = await call('planning', 'createSeance', { matiereId: String(course.id), professeurId: String(teacher.id), classeId: A.id, academicYearId: String(year.id), dayOfWeek: 1, startTime: start, endTime: end });
      return r.seance;
    };
    let seance: any;
    let second: any;
    await silent('the timetable being built', async () => { seance = await mkSeance('08:00', '10:00'); second = await mkSeance('10:00', '12:00'); });
    let monday = 7; while (new Date(`${inDays(monday)}T00:00:00Z`).getUTCDay() !== 1) monday++;
    n = await after('session.cancelled', 2, () => call('planning', 'cancelOccurrence', { seanceId: seance.id, date: inDays(monday), reason: 'Teacher ill' }));
    check('one class cancelled → its class, with the day and the reason', to(n) === CLASS_A && n[0].data?.date === inDays(monday) && n[0].data?.reason === 'Teacher ill' && n[0].data?.subject === 'Algorithms', n);
    n = await after('session.restored', 2, () => call('planning', 'restoreOccurrence', { seanceId: seance.id, date: inDays(monday) }));
    check('put back → its class', to(n) === CLASS_A, n);
    await silent('putting back a class that was not cancelled', () => call('planning', 'restoreOccurrence', { seanceId: seance.id, date: inDays(monday) }));
    n = await after('session.changed', 2, () => call('planning', 'updateSeance', { id: seance.id, dayOfWeek: 2, startTime: '14:00', endTime: '16:00' }));
    check('a class moved in the week → the new day and time', to(n) === CLASS_A && n[0].data?.weekday === 2 && n[0].data?.start === '14:00', n);
    await call('planning', 'updateSeance', { id: second.id, startTime: '10:30' });
    await pause(400);
    n = await got('session.changed', 2);
    check('several changes → one notice with a count', n.length === 2 && n.every((r) => r.data?.count === 2 && r.message.startsWith('2 changes')), n);
    await readAll();
    await call('planning', 'updateSeance', { id: second.id, startTime: '10:15' });
    await pause(400);
    n = await got('session.changed', 4);
    check('once read, the next change starts a new notice', n.length === 4 && n.filter((r) => r.data?.count === 1).length === 2, n);
    await silent('notes on a class', () => call('planning', 'updateSeance', { id: seance.id, notes: 'internal' }));
    n = await after('session.removed', 2, () => call('planning', 'deleteSeance', { id: second.id }));
    check('a class removed from the timetable → its class', to(n) === CLASS_A && n[0].data?.subject === 'Algorithms', n);

    // ------------------------------------------------------------------------------------------
    banner('Results');
    let grade: any;
    await silent('marks entered and corrected before publication', async () => {
      grade = (await call('grades', 'create', { classId: A.id, studentId: sam, value: 12, category: 'exam' })).grade;
      await call('grades', 'update', { id: grade.id, value: 13 });
    });
    await call('grades', 'publishResults', { classId: A.id, published: true });
    await got('results.published', 2);
    n = await after('grade.changed', 1, () => call('grades', 'update', { id: grade.id, value: 15 }));
    check('a published mark changed → that student only', to(n) === SAM, n);
    check('…without the mark itself', !JSON.stringify(n[0]).includes('15'), n[0]);
    await call('grades', 'bulkCreate', { classId: A.id, category: 'cc', grades: [{ studentId: sam, value: 10 }, { studentId: lea, value: 11 }] });
    await pause(400);
    n = await got('grade.changed', 2);
    check('marks added after publication are counted together', to(n) === CLASS_A && n.find((r) => r.user_email === SAM)?.data?.count === 2, n);
    await silent('the marks sheet saved again without a change', () => call('grades', 'update', { id: grade.id, value: 15 }));
    n = await after('grade.changed', 1, () => call('grades', 'delete', { id: grade.id }));
    check('a published mark deleted → that student', to(n) === SAM, n);

    const pv = (await call('deliberation', 'save', { classId: A.id })).deliberation;
    await silent('the jury still working (submitted, reviewed, validated)', async () => {
      for (const status of ['submitted', 'reviewed', 'validated']) await call('deliberation', 'updatePvStatus', { id: pv.id, status });
    });
    n = await after('jury.published', 2, () => call('deliberation', 'updatePvStatus', { id: pv.id, status: 'published' }));
    check('the jury decisions published → the class', to(n) === CLASS_A, n);

    // ------------------------------------------------------------------------------------------
    banner('Complaints and requests');
    const complaint = (await call('complaints', 'create', { studentId: sam, type: 'course', subject: 'My mark', message: 'Please check' })).complaint;
    await silent('a complaint only passed to another service', () => call('complaints', 'update', { id: complaint.id, recipient: 'administration' }));
    n = await after('complaint.answered', 1, () => call('complaints', 'update', { id: complaint.id, status: 'resolved', response: 'Your mark is right.' }));
    check('a complaint answered → the student, with the answer', to(n) === SAM && n[0].data?.reply === 'Your mark is right.' && n[0].data?.status === 'resolved' && n[0].message.includes('Your mark is right.'), n);
    const request = (await call('students', 'createRequest', { studentId: lea, type: 'other', message: 'Leave on Friday' })).request;
    n = await after('request.answered', 1, () => call('students', 'updateRequest', { id: request.id, status: 'approved', adminResponse: 'Granted' }));
    check('a request approved → the student, with the answer', to(n) === LEA && n[0].data?.status === 'approved' && n[0].data?.reply === 'Granted', n);

    // ------------------------------------------------------------------------------------------
    banner('Fees');
    const mkFee = async (studentId: string, amount: number, dueDate: string) => (await call('payments', 'create', { studentId, amount, dueDate, feeType: 'tuition', paymentMethod: 'cash' })).payment;
    const fee = await mkFee(sam, 300, inDays(2));
    const late = await mkFee(lea, 100, inDays(-2));
    await mkFee(lea, 80, inDays(-60));
    await mkFee(tom, 500, inDays(30));
    await pause(300);
    const day = app.get(DayStartedService);
    await clear();
    check('the daily tick reaches the school', (await day.tick()) >= 1);
    let soon = await got('payment.due-soon');
    let overdue = await got('payment.overdue');
    check('a fee due within 3 days → its student', to(soon) === SAM && soon[0].data?.amount === 300 && soon[0].data?.date === inDays(2), soon);
    check('a fee just past its date → its student; not an old debt, not a distant one', to(overdue) === LEA && overdue[0].data?.amount === 100, overdue);
    check('a second tick on the same day says nothing', (await day.tick()) === 0);
    await readAll();
    await day.tick(new Date(Date.now() + 86_400_000));
    await pause(500);
    soon = await got('payment.due-soon');
    overdue = await got('payment.overdue');
    check('the next day does not remind again, even once read', soon.length === 1 && overdue.length === 1, [soon, overdue]);

    n = await after('payment.received', 1, () => call('payments', 'createReceipt', { paymentId: String(fee.id), amount: 120, method: 'cash' }));
    check('a payment recorded → the amount', to(n) === SAM && n[0].data?.amount === 120, n);
    n = await after('payment.received', 1, () => call('payments', 'markPaid', { paymentId: String(late.id), status: 'paid' }));
    check('a fee marked as paid → its student', to(n) === LEA && n[0].data?.amount === 100, n);
    let invoice: any;
    await silent('a draft invoice', async () => { invoice = (await call('payments', 'createInvoice', { studentId: sam, items: [{ label: 'Tuition', description: 'Tuition', quantity: 1, unitPrice: 300, amount: 300 }] })).invoice; });
    n = await after('invoice.issued', 1, () => call('payments', 'updateInvoice', { id: String(invoice.id), status: 'sent' }));
    check('the invoice sent → the student, with its number', to(n) === SAM && !!n[0].data?.number && n[0].data.number === invoice.invoiceNumber, n);
    n = await after('scholarship.changed', 1, () => call('payments', 'setScholarship', { studentId: tom, amount: 500 }));
    check('a scholarship granted → the student', to(n) === TOM && n[0].data?.action === 'granted', n);
    n = await after('scholarship.changed', 1, () => call('payments', 'deleteScholarship', { studentId: tom }));
    check('a scholarship removed → the student', to(n) === TOM && n[0].data?.action === 'removed', n);
    const covered = await mkFee(tom, 50, inDays(1));
    await call('payments', 'setScholarship', { studentId: tom, amount: 0, percentage: 100 });
    await pause(250);
    await clear(); // …so Sam's fee is reminded again, which shows that the check below really ran
    await day.tick(new Date(Date.now() + 2 * 86_400_000));
    const reminded = await got('payment.due-soon');
    check('no reminder to a student whose scholarship covers everything', !!covered.id && to(reminded) === SAM, reminded);

    // ------------------------------------------------------------------------------------------
    banner('Course documents, class, calendar');
    n = await after('material.added', 2, () => call('materials', 'post', { courseId: String(course.id), title: 'Chapter 1', content: 'Read it' }));
    check('a course post → the classes that follow the subject', to(n) === CLASS_A && n[0].data?.course === 'Algorithms' && n[0].message === 'Chapter 1', n);
    await call('materials', 'upload', { courseId: String(course.id), classId: String(A.id), title: 'Slides', originalName: 's.pdf', mimeType: 'application/pdf', data: Buffer.from('%PDF-1.4').toString('base64') });
    await pause(400);
    n = await got('material.added', 2);
    check('a second document is counted with the first', n.length === 2 && n[0].data?.count === 2, n);

    n = await after('class.changed', 1, () => call('classes', 'enroll', { id: B.id, studentId: lea }));
    check('a student moved to another class → that student', to(n) === LEA && n[0].data?.name === 'Class B', n);
    n = await after('class.changed', 1, () => call('students', 'update', { id: lea, classId: String(A.id) }));
    check('…also when moved from their file, once', to(n) === LEA && n.length === 1 && n[0].data?.name === 'Class A', n);
    await silent('another edit of the file', () => call('students', 'update', { id: lea, phone1: '20000000' }));

    let holiday: any;
    n = await after('calendar.changed', 3, async () => { holiday = (await call('scheduling', 'createEvent', { title: 'Spring break', type: 'holiday', date: inDays(20), endDate: inDays(27) })).event; });
    check('a holiday added → every student', to(n) === [LEA, SAM, TOM].join() && n[0].data?.endDate === inDays(27), n);
    await silent('a new colour for the event', () => call('scheduling', 'updateEvent', { id: holiday.id, color: '#ff0000' }));
    n = await after('calendar.changed', 3, () => call('scheduling', 'updateEvent', { id: holiday.id, date: inDays(21), endDate: inDays(28) }));
    check('its dates moved → every student', n.length === 3 && n[0].data?.action === 'moved' && n[0].data?.date === inDays(21), n);
    n = await after('calendar.changed', 3, () => call('scheduling', 'deleteEvent', { id: holiday.id }));
    check('removed → every student', n.length === 3 && n[0].data?.action === 'removed', n);
    await silent('a past event', () => call('scheduling', 'createEvent', { title: 'Old', type: 'event', date: inDays(-9) }));

    // ------------------------------------------------------------------------------------------
    banner('Internships');
    const type = (await call('internships', 'types.create', { code: 'PFE', label: 'Final project', hasDefence: true })).type;
    const stage = (await call('internships', 'create', { typeId: String(type.id), studentId: sam, company: 'Acme', subject: 'Website', startDate: inDays(5), endDate: inDays(60) })).stage;
    const boss = { name: 'Boss', email: 'boss@acme.test' };
    await silent('a supervisor chosen by the student', () => call('internships', 'setSupervisors', { id: stage.id, companySupervisor: boss, byStudent: true }));
    n = await after('internship.supervisor', 1, () => call('internships', 'setSupervisors', { id: stage.id, companySupervisor: boss, academicTeacherId: String(teacher.id) }));
    check('an academic supervisor named by the office → the student', to(n) === SAM && n[0].data?.name === 'Ada Teacher', n);
    await db.tenantQueryForTenant(TENANT, "UPDATE internships__stage SET status = 'validated' WHERE id = $1", [stage.id]);
    n = await after('internship.defence', 1, () => call('internships', 'setDefence', { id: stage.id, defenceDate: `${inDays(70)}T14:30`, defenceRoom: 'B12' }));
    check('a defence date → the student, with time and room', to(n) === SAM && n[0].data?.date === inDays(70) && n[0].data?.start === '14:30' && n[0].data?.room === 'B12', n);
    await silent('the defence grade', () => call('internships', 'setDefence', { id: stage.id, finalGrade: 16, gradeComment: 'Good' }));

    banner('Hospital internships');
    const doc = { filename: 'a.pdf', dataBase64: Buffer.from('%PDF-1.4 a').toString('base64') };
    await call('health-internships', 'setRegionalQuota', { region: 'Tunis', maxQuota: 10 });
    const hospital = (await call('health-internships', 'createHospital', { nameFr: 'CHU Test', type: 'CHU', region: 'Tunis', departments: [{ name: 'Cardiology', maxQuota: 5 }] })).hospital;
    const place = { hospitalId: String(hospital.id), departmentId: String(hospital.departments[0].id) };
    await call('health-internships', 'uploadHospitalConvention', { ...doc, ...place, id: String(hospital.id) });
    await call('health-internships', 'uploadDepartmentAuthorization', { ...doc, ...place, id: place.departmentId });
    await call('health-internships', 'updateDepartment', { ...place, id: place.departmentId, isChefApproved: true });
    let placement: any;
    n = await after('clinical.placement', 1, async () => { placement = (await call('health-internships', 'placements.assign', { ...place, studentId: sam, startDate: inDays(10), endDate: inDays(40) })).placement; });
    check('placed by the office → the student, with hospital and dates', to(n) === SAM && n[0].data?.action === 'assigned' && n[0].data?.hospital === 'CHU Test' && n[0].data?.endDate === inDays(40), n);
    n = await after('clinical.placement', 1, () => call('health-internships', 'placements.update', { id: placement.id, endDate: inDays(45) }));
    check('new dates → the student', n[0]?.data?.action === 'dates' && n[0]?.data?.endDate === inDays(45), n);
    n = await after('clinical.placement', 1, () => call('health-internships', 'placements.update', { id: placement.id, status: 'cancelled' }));
    check('cancelled by the office → the student', n[0]?.data?.action === 'cancelled', n);
    await silent('a place the student takes and gives back themselves', async () => {
      const own = (await call('health-internships', 'placements.apply', { ...place, studentId: tom })).placement;
      await call('health-internships', 'placements.cancelMine', { id: own.id, studentId: tom });
    });
    const pending = async (studentId: string) => (await db.tenantQueryForTenant<{ id: string }>(TENANT,
      `INSERT INTO health_internships__placement (student_id, hospital_id, department_id, hospital_name, department_name, status) VALUES ($1,$2,$3,'CHU Test','Cardiology','pending') RETURNING id::text AS id`,
      [studentId, place.hospitalId, place.departmentId]))[0].id;
    const asked = await pending(lea);
    n = await after('clinical.placement', 1, () => call('health-internships', 'placements.decide', { id: asked, decision: 'refuse', note: 'Department closed' }));
    check('a request refused → the student, with the reason', to(n) === LEA && n[0].data?.action === 'refused' && n[0].data?.reason === 'Department closed', n);
    const asked2 = await pending(lea);
    n = await after('clinical.placement', 1, () => call('health-internships', 'placements.decide', { id: asked2, decision: 'accept' }));
    check('a request accepted → the student', to(n) === LEA && n[0].data?.action === 'accepted', n);
    await call('health-internships', 'clearance.save', { studentId: sam, rcPolicyNumber: 'P-1' });
    n = await after('clinical.file', 1, () => call('health-internships', 'clearance.review', { studentId: sam, decision: 'reject', note: 'Hepatitis B proof missing' }));
    check('a health file sent back → the student', to(n) === SAM && n[0].data?.approved === false, n);
    check('…without the medical reason', !JSON.stringify(n[0]).includes('Hepatitis'), n[0]);

    // ------------------------------------------------------------------------------------------
    banner('Reading them');
    const list = await call('notifications', 'list', { userEmail: SAM });
    check('the list gives the facts to the client', list.notifications[0]?.data?.approved === false && typeof list.notifications[0]?.title === 'string', list.notifications[0]);
  } finally {
    await provisioning.deprovisionTenant(TENANT).catch(() => undefined);
  }

  const failed = results.filter(([, ok]) => !ok);
  console.log(`\n${failed.length ? `❌ ${failed.length} CHECK(S) FAILED` : `✅ STUDENT NOTIFICATIONS E2E VERIFIED (${results.length} checks)`}\n`);
  await app.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
