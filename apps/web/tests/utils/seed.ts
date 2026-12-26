import { Client } from 'pg';
import * as argon2 from 'argon2';
import { randomUUID } from 'crypto';
import {
  ADMIN_EMAIL,
  DATABASE_URL,
  GRAPH_MOCK_URL,
  MANAGER_EMAIL,
  PARENT_EMAIL,
  PASSWORD,
  PROTECTED_TENANTS,
  STUDENT_EMAIL,
  SUPER_ADMIN_EMAIL,
  TEACHER_EMAIL,
  TENANT,
} from './env';
import { api, login, Session, waitForGateway } from './api';

/**
 * Test-data seeding for the Playwright UI suite — the thing that makes the
 * suite IDEMPOTENT: every run drops the test tenant (schema + control-plane
 * rows) and rebuilds it from scratch, so tests never depend on the leftovers of
 * a previous run and can be re-run any number of times.
 *
 * Isolation: this only ever touches the tenant named by E2E_UI_TENANT, on the
 * dedicated `eduscola2_e2e_ui` database. `wipe()` hard-refuses to run against a
 * known real tenant, so a mis-set env can't delete demo data.
 *
 * Seeded fixture (per the suite's needs):
 *   tenant  e2e_ui_tenant, enterprise tier (portals/AI/ISO features unlocked)
 *   users   admin@e2e.com (Admin)     → Teams "active"
 *           teacher@e2e.com (Teacher) → Teams "failed"  (retry-button coverage)
 *           student@e2e.com (Student) → Teams "pending"
 *           manager@e2e.com (Manager) → same module set as Admin in nav terms,
 *                                        but AdminOnly routes still bounce them
 *           parent@e2e.com (Parent)   → linked to the portal student (Sami)
 *                                        via a /parents record, same email
 *   platform superadmin@e2e.com — a SEPARATE account (not the tenant Admin),
 *           flagged is_super_admin for the apps/admin backoffice suite.
 *   data    3 teachers, 5 students, 2 courses, 2 classes (+ enrollments),
 *           grades and payments for the current semester, plus one seed row
 *           each for Rooms/Programs/Applicants/Documents so the
 *           smoke specs for those modules have real content to assert on.
 */

export interface SeededTeacher {
  id: string;
  name: string;
  email: string;
}
export interface SeededStudent {
  id: string;
  name: string;
  email: string;
}
export interface SeededClass {
  id: string;
  name: string;
}

export interface SeedResult {
  admin: Session;
  adminUserId: string;
  teacherUserId: string;
  studentUserId: string;
  managerUserId: string;
  parentUserId: string;
  superAdminUserId: string;
  teachers: SeededTeacher[];
  students: SeededStudent[];
  classes: SeededClass[];
  courses: { id: string; name: string; code: string }[];
  parent: { id: string; name: string; email: string };
  room: { id: string; name: string; code: string };
  program: { id: string; name: string; code: string };
  applicant: { id: string; firstName: string; lastName: string };
  documentType: { id: string; name: string };
  documentRequest: { id: string };
}

const CONTROL = process.env.CONTROL_PLANE_SCHEMA ?? 'control_plane';

async function withDb<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Toggle the mock Graph's failure mode (drives the "failed" Teams state). */
export async function setGraphFailMode(fail: boolean): Promise<void> {
  await fetch(`${GRAPH_MOCK_URL}/__fail`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fail }),
  });
}

/**
 * Drop every trace of the test tenant. Guarded: refuses to touch a real tenant
 * even if someone points E2E_UI_TENANT at one.
 */
export async function wipe(): Promise<void> {
  if (PROTECTED_TENANTS.includes(TENANT) || !/^[a-z][a-z0-9_]*$/.test(TENANT)) {
    throw new Error(`refusing to wipe tenant "${TENANT}" — not a valid, disposable test tenant`);
  }
  await withDb(async (c) => {
    // Business data lives in the tenant's own schema; the control-plane rows
    // cascade from tenants (roles/entitlements/installations/users).
    await c.query(`DROP SCHEMA IF EXISTS ${`t_${TENANT}`} CASCADE`);
    await c.query(`DELETE FROM ${CONTROL}.users WHERE tenant_id = $1`, [TENANT]);
    await c.query(`DELETE FROM ${CONTROL}.tenants WHERE id = $1`, [TENANT]);
    // The fixture logins are unique platform-wide: clear any orphans from an
    // interrupted run so /auth/register can recreate them.
    await c.query(`DELETE FROM ${CONTROL}.users WHERE email = ANY($1)`, [
      [ADMIN_EMAIL, TEACHER_EMAIL, STUDENT_EMAIL, MANAGER_EMAIL, PARENT_EMAIL, SUPER_ADMIN_EMAIL],
    ]);
    await c.query(`DELETE FROM ${CONTROL}.migration_ledger WHERE scope = $1`, [TENANT]);
  });
}

/**
 * Drop a disposable tenant created BY a test (the registration wizard spec makes
 * its own org, which is not the seeded fixture tenant). Same guard as wipe():
 * a real tenant is never a valid target, whatever the caller passes.
 */
export async function dropTenant(code: string): Promise<void> {
  if (PROTECTED_TENANTS.includes(code) || !/^[a-z][a-z0-9_]*$/.test(code)) {
    throw new Error(`refusing to drop tenant "${code}" — not a valid, disposable test tenant`);
  }
  await withDb(async (c) => {
    await c.query(`DROP SCHEMA IF EXISTS ${`t_${code}`} CASCADE`);
    await c.query(`DELETE FROM ${CONTROL}.users WHERE tenant_id = $1`, [code]);
    await c.query(`DELETE FROM ${CONTROL}.tenants WHERE id = $1`, [code]);
    await c.query(`DELETE FROM ${CONTROL}.migration_ledger WHERE scope = $1`, [code]);
  });
}

/**
 * Occupy a tenant code without provisioning anything behind it.
 *
 * Registration rejects a duplicate on `getTenant(code)` — the tenants ROW is
 * what makes a code taken — so a test about the duplicate path doesn't need a
 * real org, and building one costs a full 20-plugin migration run. Cleaned up
 * by dropTenant(), same as any other disposable tenant.
 */
export async function takeTenantCode(code: string): Promise<void> {
  if (PROTECTED_TENANTS.includes(code) || !/^[a-z][a-z0-9_]*$/.test(code)) {
    throw new Error(`refusing to squat tenant "${code}" — not a valid, disposable test tenant`);
  }
  await withDb(async (c) => {
    await c.query(
      `INSERT INTO ${CONTROL}.tenants (id, name, schema_name) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO NOTHING`,
      [code, 'Code Squatter', `t_${code}`],
    );
  });
}

/** Read back a registered org + its admin, to prove the wizard's data landed. */
export async function registeredOrg(code: string): Promise<{
  org_type: string | null;
  country: string | null;
  language: string | null;
  contact_person: string | null;
  timezone: string | null;
  phone: string | null;
  /** The GRANTED role name — always Admin for a self-service org creator. */
  role: string | null;
  terms_accepted_at: Date | null;
  privacy_accepted_at: Date | null;
} | null> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `SELECT t.org_type, t.country, t.language, t.contact_person, t.timezone,
              u.phone, u.terms_accepted_at, u.privacy_accepted_at, r.name AS role
         FROM ${CONTROL}.tenants t
         JOIN ${CONTROL}.users u ON u.tenant_id = t.id
         LEFT JOIN ${CONTROL}.roles r ON r.id = u.role_id
        WHERE t.id = $1
        ORDER BY u.created_at
        LIMIT 1`,
      [code],
    );
    return rows[0] ?? null;
  });
}

/** Create a control-plane user inside the test tenant with the given role. */
async function createUser(email: string, roleName: string): Promise<string> {
  const id = randomUUID();
  const hash = await argon2.hash(PASSWORD);
  await withDb(async (c) => {
    await c.query(
      `INSERT INTO ${CONTROL}.users (id, email, password_hash, tenant_id, email_verified, email_verified_at)
       VALUES ($1,$2,$3,$4,true,now())`,
      [id, email, hash, TENANT],
    );
    await c.query(
      `UPDATE ${CONTROL}.users SET role_id = (SELECT id FROM ${CONTROL}.roles WHERE tenant_id=$2 AND name=$3)
        WHERE id = $1`,
      [id, TENANT, roleName],
    );
  });
  return id;
}

function isoDay(offsetDays = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** Install and activate every marketplace plugin, dependencies first. */
async function installPlugins(token: string): Promise<void> {
  type Plugin = { id: string; installationStatus: string; dependencies: string[]; compatible: boolean };
  const { plugins } = await api<{ plugins: Plugin[] }>('/administration/marketplace', { token });
  const active = new Set(plugins.filter((p) => p.installationStatus === 'enabled').map((p) => p.id));
  let todo = plugins.filter((p) => p.compatible && !active.has(p.id));
  while (todo.length) {
    const next = todo.filter((p) => p.dependencies.every((d) => active.has(d)));
    if (!next.length) throw new Error(`plugins with unmet dependencies: ${todo.map((p) => p.id).join(', ')}`);
    for (const p of next) {
      if (!['installed', 'disabled'].includes(p.installationStatus)) {
        await api(`/administration/marketplace/${p.id}/install`, { method: 'POST', token, body: {} });
      }
      await api(`/administration/marketplace/${p.id}/activate`, { method: 'POST', token, body: {} });
      active.add(p.id);
    }
    todo = todo.filter((p) => !active.has(p.id));
  }
}

/** Wipe + rebuild the test tenant. Returns the seeded fixture. */
export async function seed(): Promise<SeedResult> {
  await waitForGateway();
  await setGraphFailMode(false);
  await wipe();

  // 1. Tenant + Admin. Registration provisions the schema, seeds the default
  //    roles and enables every plugin — and (Teams configured) provisions the
  //    admin's Teams account in the background → "active".
  const registered = await api<{ token: string; user: Session['user'] }>('/auth/register', {
    method: 'POST',
    body: {
      email: ADMIN_EMAIL,
      password: PASSWORD,
      tenantName: 'E2E UI Tenant',
      tenantCode: TENANT,
      userFullName: 'E2E Admin',
    },
  });
  const admin: Session = { token: registered.token, user: registered.user };
  const adminUserId = registered.user.userId;

  // 2. Enterprise tier so the portals / AI / ISO features are unlocked. Done
  //    through the API (not SQL) so the tenant cache is invalidated for us.
  await api('/subscription', { method: 'PUT', token: admin.token, body: { tier: 'enterprise' } });

  // 2b. A new school only gets the default plugins: its Admin installs the others from the
  //     marketplace, so the seed does the same.
  await installPlugins(admin.token);

  // 3. The Teacher + Student logins. Their emails MUST match a teacher/student
  //    record: the portals resolve identity by the JWT's email.
  const teacherUserId = await createUser(TEACHER_EMAIL, 'Teacher');
  const studentUserId = await createUser(STUDENT_EMAIL, 'Student');

  // 3b. Manager — no business record needed, it is a staff role like Admin.
  const managerUserId = await createUser(MANAGER_EMAIL, 'Manager');

  // 3c. A dedicated platform-owner account, SEPARATE from the tenant Admin —
  //     isSuperAdmin is a claim bootstrapped onto an existing account, not a
  //     role, and keeping it off the tenant Admin keeps "platform owner" and
  //     "this tenant's Admin" from being conflated in the fixture.
  const superAdminUserId = await createUser(SUPER_ADMIN_EMAIL, 'Admin');
  await withDb((c) => c.query(`UPDATE ${CONTROL}.users SET is_super_admin = true WHERE id = $1`, [superAdminUserId]));

  // 4. People. teachers[0]/students[0] are the portal identities.
  const teachers: SeededTeacher[] = [];
  for (const t of [
    { name: 'Nadia Teacher', email: TEACHER_EMAIL, subject: 'Mathematics' },
    { name: 'Omar Haddad', email: 'omar.teacher@e2e.com', subject: 'Physics' },
    { name: 'Sonia Ben Ali', email: 'sonia.teacher@e2e.com', subject: 'Biology' },
  ]) {
    const r = await api<{ teacher: SeededTeacher }>('/teachers', { method: 'POST', token: admin.token, body: t });
    teachers.push(r.teacher);
  }

  const students: SeededStudent[] = [];
  for (const s of [
    { name: 'Sami Student', email: STUDENT_EMAIL },
    { name: 'Lina Trabelsi', email: 'lina.student@e2e.com' },
    { name: 'Youssef Gharbi', email: 'youssef.student@e2e.com' },
    { name: 'Emna Karray', email: 'emna.student@e2e.com' },
    { name: 'Karim Bouzid', email: 'karim.student@e2e.com' },
  ]) {
    const r = await api<{ student: SeededStudent }>('/students', { method: 'POST', token: admin.token, body: { gender: 'F', ...s } });
    students.push(r.student);
  }

  // 5. Courses (taught by the portal teacher) + classes.
  const courses: { id: string; name: string; code: string }[] = [];
  for (const c of [
    { name: 'Algebra I', code: 'MATH101', credits: 3, teacherId: teachers[0].id },
    { name: 'Mechanics', code: 'PHYS101', credits: 4, teacherId: teachers[1].id },
  ]) {
    const r = await api<{ course: { id: string; name: string; code: string } }>('/courses', {
      method: 'POST',
      token: admin.token,
      body: c,
    });
    courses.push(r.course);
  }

  const classes: SeededClass[] = [];
  for (const k of [
    { courseId: courses[0].id, teacherId: teachers[0].id, name: 'Algebra I — Group A', room: 'A101' },
    { courseId: courses[1].id, teacherId: teachers[0].id, name: 'Mechanics — Group B', room: 'B202' },
  ]) {
    const r = await api<{ class: SeededClass }>('/classes', {
      method: 'POST',
      token: admin.token,
      body: {
        ...k,
        startDate: isoDay(-30),
        endDate: isoDay(90),
        capacity: 30,
        hoursPerWeek: 3,
        schedule: 'Mon/Wed 10:00',
      },
    });
    classes.push(r.class);
  }

  // 6. Enrollments — the portal student is in both classes.
  for (const s of students.slice(0, 4)) {
    await api(`/classes/${classes[0].id}/students`, { method: 'POST', token: admin.token, body: { studentId: s.id } });
  }
  // Not Sami: a student is in one class, so a second enrolment would take them out of Group A.
  await api(`/classes/${classes[1].id}/students`, {
    method: 'POST',
    token: admin.token,
    body: { studentId: students[3].id },
  });

  // 7. Grades + payments for the current semester.
  for (const [i, s] of students.slice(0, 4).entries()) {
    await api('/grades', {
      method: 'POST',
      token: admin.token,
      body: {
        classId: classes[0].id,
        studentId: s.id,
        value: 12 + i,
        type: 'exam',
        category: 'exam',
        coefficient: 2,
        date: isoDay(-7),
        teacherId: teachers[0].id,
      },
    });
  }
  await api('/payments', {
    method: 'POST',
    token: admin.token,
    body: { studentId: students[0].id, amount: 250, dueDate: isoDay(14), description: 'Term 1 tuition' },
  });
  await api('/payments', {
    method: 'POST',
    token: admin.token,
    body: { studentId: students[1].id, amount: 180, dueDate: isoDay(-3), description: 'Lab fee' },
  });

  // 7b. Parent — linked to the portal student (Sami). Same email-matching
  //     pattern as Teacher/Student: the parent portal resolves identity by the
  //     JWT's email against this record.
  const parentRecord = await api<{ parent: { id: string; name: string; email: string } }>('/parents', {
    method: 'POST',
    token: admin.token,
    body: { name: 'Pat Parent', email: PARENT_EMAIL, phone: '+216 20 000 000', studentIds: [students[0].id] },
  });
  const parentUserId = await createUser(PARENT_EMAIL, 'Parent');

  // 7c. One representative row per remaining module, so their smoke specs have
  //     real content to assert on rather than only an empty state.
  const room = (
    await api<{ room: { id: string; name: string; code: string } }>('/rooms', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Main Hall', code: 'MH1', capacity: 40, equipment: ['projector'] },
    })
  ).room;

  const program = (
    await api<{ program: { id: string; name: string; code: string } }>('/programs', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Bachelor of Science', code: 'BSC', durationYears: 3, gradeFormula: 'CC_40_EX_60' },
    })
  ).program;

  // Applicants have no admin-side create endpoint — only the public
  // application form does, so the seed uses it exactly as a real applicant
  // would (tenantId in the body stands in for the tenant header a real
  // applicant's browser would send via the subdomain).
  const applicant = (
    await api<{ applicant: { id: string; firstName: string; lastName: string } }>('/applicants/public', {
      method: 'POST',
      body: {
        tenantId: TENANT,
        firstName: 'Amine',
        lastName: 'Applicant',
        email: 'amine.applicant@e2e.com',
        programId: program.id,
      },
    })
  ).applicant;

  const documentType = (
    await api<{ type: { id: string; name: string } }>('/documents/types', {
      method: 'POST',
      token: admin.token,
      body: { name: 'Enrollment Certificate', requiresSignature: true },
    })
  ).type;
  const documentRequest = (
    await api<{ request: { id: string } }>('/documents/requests', {
      method: 'POST',
      token: admin.token,
      body: { studentId: students[0].id, typeId: documentType.id },
    })
  ).request;

  // 8. Teams states. The admin is already "active" (registration provisioned it
  //    through the mock); drive the teacher to "failed" with the mock's fail
  //    mode so the Retry button has a real subject. The student stays "pending"
  //    (created straight in the control plane, never provisioned).
  await waitForTeamsStatus(adminUserId, 'active');
  await setGraphFailMode(true);
  await api(`/users/${teacherUserId}/teams/retry`, { method: 'POST', token: admin.token }).catch(() => undefined);
  await setGraphFailMode(false);

  return {
    admin,
    adminUserId,
    teacherUserId,
    studentUserId,
    managerUserId,
    parentUserId,
    superAdminUserId,
    teachers,
    students,
    classes,
    courses,
    parent: parentRecord.parent,
    room,
    program,
    applicant,
    documentType,
    documentRequest,
  };
}

/**
 * Restore a user's login password directly in the DB.
 *
 * Specs that exercise a REAL password-reset/change flow (the backoffice's
 * "Reset password", a future self-service change-password test, …) mutate a
 * shared fixture account's actual credential — every other spec's `login()`
 * call for that email breaks for the REST OF THE RUN unless it's restored.
 * Call this in a `finally`/`afterEach`, never bare at the end of a test body
 * (a failed assertion above it would otherwise skip the restore).
 */
export async function restorePassword(email: string, password: string = PASSWORD): Promise<void> {
  const hash = await argon2.hash(password);
  await withDb((c) => c.query(`UPDATE ${CONTROL}.users SET password_hash = $2 WHERE email = $1`, [email, hash]));
}

/** Teams provisioning is fire-and-forget on signup — give it a moment. */
export async function waitForTeamsStatus(userId: string, status: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const row = await withDb((c) =>
      c.query<{ teams_status: string }>(`SELECT teams_status FROM ${CONTROL}.users WHERE id=$1`, [userId]),
    );
    if (row.rows[0]?.teams_status === status) return;
    if (Date.now() > deadline) {
      throw new Error(`user ${userId} never reached teams_status="${status}" (last: ${row.rows[0]?.teams_status})`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

/**
 * Force a user's Teams state straight in the control plane.
 *
 * Specs MUTATE Teams state (retry heals a user, sync heals everyone), so any
 * spec that asserts on a particular badge must first put the fixture back into
 * the state it expects — otherwise it would depend on file execution order.
 */
export async function setTeamsStatusDirect(
  email: string,
  status: 'pending' | 'active' | 'failed',
  error: string | null = null,
): Promise<void> {
  await withDb((c) =>
    c.query(
      `UPDATE ${CONTROL}.users
          SET teams_status = $2,
              teams_error = $3,
              teams_provisioned_at = CASE WHEN $2 = 'active' THEN COALESCE(teams_provisioned_at, now()) ELSE teams_provisioned_at END,
              teams_aad_id = CASE WHEN $2 = 'active' THEN COALESCE(teams_aad_id, 'mock-aad-fixture') ELSE teams_aad_id END
        WHERE email = $1`,
      [email, status, error],
    ),
  );
}

/** Put the three fixture users back to one-of-each Teams state. */
export async function resetTeamsFixtureStates(): Promise<void> {
  await setGraphFailMode(false);
  await setTeamsStatusDirect(ADMIN_EMAIL, 'active');
  await setTeamsStatusDirect(TEACHER_EMAIL, 'failed', 'mock: graph unavailable (500)');
  await setTeamsStatusDirect(STUDENT_EMAIL, 'pending');
}

/** Read a user's Teams status straight from the control plane (assertions). */
export async function teamsStatusOf(email: string): Promise<string | null> {
  const res = await withDb((c) =>
    c.query<{ teams_status: string }>(`SELECT teams_status FROM ${CONTROL}.users WHERE email=$1`, [email]),
  );
  return res.rows[0]?.teams_status ?? null;
}
