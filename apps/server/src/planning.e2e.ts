import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  Database,
} from '@eduscola/core';
import planningPlugin from '@eduscola/plugin-planning';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import teachersPlugin from '@eduscola/plugin-teachers';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Planning end-to-end suite — séances (weekly class sessions).
 *
 * Covers the whole surface through REAL HTTP against the gateway: CRUD, the
 * three conflict kinds and the force override, week-parity isolation, week
 * expansion onto real dates, validity windows, holiday suppression, per-date
 * cancellation, and academic-year isolation.
 *
 * `courses` and `classes` are deliberately NOT registered: matière/classe ids
 * then stay opaque strings, which exercises the best-effort branch of
 * `assertExists` (a bus call that FAILS must let the write through — only a
 * successful "no such row" reply refuses). `teachers` IS registered, so the
 * refusal path is covered too.
 *
 * Runs against the SHARED dev tenant `acme` rather than provisioning its own,
 * because a throwaway schema created through the runtime provisioner has no
 * Prisma ledger and `scripts/prisma-migrate-tenants.sh` then refuses to align
 * it — which is what stalls `./deploy.sh`. Everything it creates (séances, two
 * academic years, two rooms, two teachers, one holiday) is named with an E2E
 * prefix and removed in the `finally`, and acme's subscription tier is restored.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

/** Same ISO-8601 week number the plugin computes — used to pick even/odd weeks. */
function isoWeekOf(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  const target = new Date(d);
  target.setUTCDate(target.getUTCDate() + 3 - ((target.getUTCDay() + 6) % 7));
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
  return 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
}
const pad = (n: number) => String(n).padStart(2, '0');
function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const TENANT = 'acme';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the planning e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant(TENANT))) await provisioning.provisionTenant(TENANT, 'Acme Institute');
  // `timetabling` is an enterprise key; set the tier directly rather than through
  // PUT /subscription, which is off unless SELF_SERVICE_TIER_CHANGE is set.
  // The original tier is restored in the finally — acme is the shared demo tenant.
  const originalTier = (await repo.getTenant(TENANT))!.subscription_tier;
  await repo.updateSubscription(TENANT, 'enterprise');
  await repo.seedDefaultRoles(TENANT);

  for (const plugin of [planningPlugin, schedulingPlugin, teachersPlugin]) {
    await runtime.register(plugin);
    await repo.grantEntitlement(TENANT, plugin.manifest.entitlement);
    await runtime.enableForTenant(TENANT, plugin.manifest.id);
  }
  // Repeatable: wipe only the tables this plugin OWNS (exceptions cascade from
  // séances). acme's rooms/years/teachers/calendar belong to the demo stack and
  // are never truncated — this suite adds its own, prefixed, and removes them.
  const wipePlanning = async () => {
    for (const tbl of ['planning__seance_exception', 'planning__seance', 'planning__slot']) {
      await db.tenantQueryForTenant(TENANT, `DELETE FROM ${tbl}`);
    }
  };
  await wipePlanning();

  const token = jwt.sign(
    { userId: `e2e-${TENANT}`, email: `${TENANT}@e2e.test`, tenantId: TENANT, role: 'Admin' },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );

  const PORT = Number(process.env.E2E_PLANNING_PORT ?? 4163);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  try {
  // ---------------------------------------------------------------- fixtures
  const yearRes = await send('POST', '/academic-years', {
    name: 'E2E Planning 2026-2027',
    startDate: '2026-09-01',
    endDate: '2027-06-30',
  });
  const yearId = String(yearRes.body?.year?.id ?? '');
  const otherYearRes = await send('POST', '/academic-years', {
    name: 'E2E Planning 2027-2028',
    startDate: '2027-09-01',
    endDate: '2028-06-30',
  });
  const otherYearId = String(otherYearRes.body?.year?.id ?? '');

  const roomRes = await send('POST', '/rooms', { name: 'E2E Planning Salle 101', code: 'E2E-PLAN-101', capacity: 40 });
  const roomId = String(roomRes.body?.room?.id ?? '');
  const room2Res = await send('POST', '/rooms', { name: 'E2E Planning Salle 102', code: 'E2E-PLAN-102', capacity: 40 });
  const room2Id = String(room2Res.body?.room?.id ?? '');

  const profRes = await send('POST', '/teachers', { name: 'Prof. Dupont', email: 'dupont@planning-e2e.test' });
  const profId = String(profRes.body?.teacher?.id ?? '');
  const prof2Res = await send('POST', '/teachers', { name: 'Prof. Martin', email: 'martin@planning-e2e.test' });
  const prof2Id = String(prof2Res.body?.teacher?.id ?? '');

  check('fixtures: academic years, rooms and teachers created', !!(yearId && otherYearId && roomId && room2Id && profId && prof2Id));

  const MATH = 'course-math';
  const CLASSE_A = 'classe-a';
  const CLASSE_B = 'classe-b';

  const base = {
    matiereId: MATH,
    professeurId: profId,
    classeId: CLASSE_A,
    academicYearId: yearId,
    salleId: roomId,
    dayOfWeek: 1,
    startTime: '09:00',
    endTime: '10:30',
  };

  // ==========================================================================
  banner('1. Create a séance + validation');

  const created = await send('POST', '/planning/seances', base);
  const seance = created.body?.seance;
  const seanceId = String(seance?.id ?? '');
  check('create → 2xx with the séance', created.ok && !!seanceId);
  check('professeur name resolved over the bus', seance?.professeurName === 'Prof. Dupont');
  check('salle name resolved over the bus', seance?.salleName === 'E2E Planning Salle 101');
  check('unregistered plugin → name null, write still allowed', seance?.matiereName === null && seance?.matiereId === MATH);
  check('weekParity defaults to "all"', seance?.weekParity === 'all');

  const noTeacher = await send('POST', '/planning/seances', { ...base, professeurId: undefined, dayOfWeek: 3 });
  check(
    'create without a professeur → 2xx, teacher null (feedback #27)',
    noTeacher.ok && noTeacher.body?.seance?.professeurId === null && noTeacher.body?.seance?.professeurName === null,
  );

  check(
    'endTime before startTime → 400',
    (await send('POST', '/planning/seances', { ...base, classeId: CLASSE_B, startTime: '11:00', endTime: '10:00' })).status === 400,
  );
  check(
    'midnight 00:00 as endTime is valid (21:00 to 00:00) → 201',
    (await send('POST', '/planning/seances', { ...base, classeId: CLASSE_B, salleId: room2Id, startTime: '21:00', endTime: '00:00' })).status === 201,
  );
  check(
    'dayOfWeek out of 1..7 → 400',
    (await send('POST', '/planning/seances', { ...base, classeId: CLASSE_B, dayOfWeek: 8 })).status === 400,
  );
  check(
    'malformed time → 400',
    (await send('POST', '/planning/seances', { ...base, classeId: CLASSE_B, startTime: '9h' })).status === 400,
  );
  check(
    'unknown professeur (plugin registered) → 404',
    (await send('POST', '/planning/seances', { ...base, classeId: CLASSE_B, professeurId: '999999' })).status === 404,
  );

  // ==========================================================================
  banner('2. Conflicts — professeur / classe / salle');

  // Same teacher, overlapping time, different class and room.
  const profClash = await send('POST', '/planning/seances', {
    ...base,
    classeId: CLASSE_B,
    salleId: room2Id,
    startTime: '10:00',
    endTime: '11:00',
  });
  check('same professeur overlapping → 409', profClash.status === 409);
  check('409 body carries the clashing séance', Array.isArray(profClash.body?.conflicts) && profClash.body.conflicts.length === 1);
  check('409 names the conflict kind', profClash.body?.conflicts?.[0]?.kind === 'professeur');
  check('409 conflict is the resolved séance, not a bare id', profClash.body?.conflicts?.[0]?.seance?.id === seanceId);

  const classClash = await send('POST', '/planning/seances', {
    ...base,
    professeurId: prof2Id,
    salleId: room2Id,
    startTime: '10:00',
    endTime: '11:00',
  });
  check('same classe overlapping → 409 (kind=classe)', classClash.status === 409 && classClash.body?.conflicts?.[0]?.kind === 'classe');

  const roomClash = await send('POST', '/planning/seances', {
    ...base,
    professeurId: prof2Id,
    classeId: CLASSE_B,
    startTime: '10:00',
    endTime: '11:00',
  });
  check('same salle overlapping → 409 (kind=salle)', roomClash.status === 409 && roomClash.body?.conflicts?.[0]?.kind === 'salle');

  // Adjacent is not overlapping.
  const adjacent = await send('POST', '/planning/seances', {
    ...base,
    professeurId: prof2Id,
    classeId: CLASSE_B,
    salleId: room2Id,
    startTime: '10:30',
    endTime: '12:00',
  });
  check('touching slots (10:30 after 09:00-10:30) do NOT clash', adjacent.ok);
  const adjacentId = String(adjacent.body?.seance?.id ?? '');

  // Different day never clashes.
  const otherDay = await send('POST', '/planning/seances', { ...base, dayOfWeek: 2 });
  check('same everything on another day → allowed', otherDay.ok);

  // Different academic year never clashes.
  const otherYear = await send('POST', '/planning/seances', { ...base, academicYearId: otherYearId });
  check('same slot in a DIFFERENT academic year → allowed', otherYear.ok);

  // Preview endpoint agrees with the write path.
  const countBeforePreview = (await send('GET', `/planning/seances?academicYearId=${yearId}`)).body?.seances?.length;
  const preview = await send('POST', '/planning/conflicts', {
    academicYearId: yearId,
    professeurId: profId,
    classeId: CLASSE_B,
    dayOfWeek: 1,
    startTime: '09:30',
    endTime: '10:00',
  });
  check('POST /planning/conflicts previews without writing', preview.ok && preview.body?.hasConflict === true);
  const stillCount = (await send('GET', `/planning/seances?academicYearId=${yearId}`)).body?.seances?.length;
  check('preview wrote nothing', stillCount === countBeforePreview);

  // ==========================================================================
  banner('3. Force override');

  const forced = await send('POST', '/planning/seances', {
    ...base,
    classeId: CLASSE_B,
    salleId: room2Id,
    startTime: '10:00',
    endTime: '11:00',
    force: true,
  });
  check('force:true saves despite the conflict', forced.ok && !!forced.body?.seance?.id);
  check('forced response still REPORTS the conflicts', (forced.body?.conflicts?.length ?? 0) >= 1);
  const forcedId = String(forced.body?.seance?.id ?? '');
  await send('DELETE', `/planning/seances/${forcedId}`);

  // ==========================================================================
  banner('4. Week parity isolation');

  const evenSeance = await send('POST', '/planning/seances', {
    ...base,
    classeId: CLASSE_B,
    salleId: room2Id,
    professeurId: prof2Id,
    dayOfWeek: 3,
    weekParity: 'even',
  });
  check('even-week séance created', evenSeance.ok);
  const oddSeance = await send('POST', '/planning/seances', {
    ...base,
    classeId: CLASSE_B,
    salleId: room2Id,
    professeurId: prof2Id,
    dayOfWeek: 3,
    weekParity: 'odd',
  });
  check('odd-week séance in the SAME slot → allowed (never the same week)', oddSeance.ok);
  const allWeeks = await send('POST', '/planning/seances', {
    ...base,
    classeId: CLASSE_B,
    salleId: room2Id,
    professeurId: prof2Id,
    dayOfWeek: 3,
    weekParity: 'all',
  });
  check('an "all weeks" séance in that slot → 409 (it meets both)', allWeeks.status === 409);
  const evenId = String(evenSeance.body?.seance?.id ?? '');
  const oddId = String(oddSeance.body?.seance?.id ?? '');

  // ==========================================================================
  banner('5. Week expansion');

  // Pick a Monday inside the academic year, then an even and an odd week.
  const someMonday = '2026-09-14';
  const w1 = isoWeekOf(someMonday) % 2 === 0 ? someMonday : shiftDays(someMonday, 7);
  const evenWeek = w1;
  const oddWeek = shiftDays(w1, 7);

  const weekA = await send('GET', `/planning/week?weekStart=${evenWeek}&academicYearId=${yearId}`);
  check('GET /planning/week → 2xx', weekA.ok);
  check('week snaps to Monday', weekA.body?.weekStart === evenWeek);
  check('5 day columns by default (no weekend)', weekA.body?.days?.length === 5);
  check('week parity reported', weekA.body?.weekParity === 'even');
  const monday = weekA.body?.days?.[0];
  check('Monday column carries dayOfWeek 1 and a real date', monday?.dayOfWeek === 1 && /^\d{4}-\d{2}-\d{2}$/.test(monday?.date ?? ''));
  check('Monday 09:00 séance expands onto the week', (monday?.occurrences ?? []).some((o: any) => o.seance.id === seanceId));

  // A TEACHER sees only the séances they teach (feedback #446), never a
  // colleague's session in the same class.
  const asTeacher = async (email: string, path: string) => {
    const tok = jwt.sign({ userId: `e2e-t-${email}`, email, tenantId: TENANT, role: 'Teacher' }, secret, { algorithm: 'HS256', expiresIn: 600 });
    const r = await fetch(`${B}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
    return { ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const allSeances = ((await send('GET', `/planning/seances?academicYearId=${yearId}`)).body?.seances ?? []) as any[];
  const dupont = ((await asTeacher('dupont@planning-e2e.test', `/planning/seances?academicYearId=${yearId}`)).body?.seances ?? []) as any[];
  const martin = ((await asTeacher('martin@planning-e2e.test', `/planning/seances?academicYearId=${yearId}`)).body?.seances ?? []) as any[];
  check('teacher view: Dupont sees only séances he teaches',
    dupont.length > 0 && dupont.every((x) => String(x.professeurId) === profId) && dupont.length === allSeances.filter((x) => String(x.professeurId) === profId).length);
  check('teacher view: Martin sees none of Dupont\'s séances', martin.every((x) => String(x.professeurId) === prof2Id));
  const dupontWeek = await asTeacher('dupont@planning-e2e.test', `/planning/week?weekStart=${evenWeek}&academicYearId=${yearId}`);
  check('teacher week view carries only their own occurrences',
    dupontWeek.ok && (dupontWeek.body?.days ?? []).every((d: any) => (d.occurrences ?? []).every((o: any) => String(o.seance.professeurId) === profId)));

  const wednesdayEven = weekA.body?.days?.[2];
  const evenIds = (wednesdayEven?.occurrences ?? []).map((o: any) => String(o.seance.id));
  check('even week shows the even séance only', evenIds.includes(evenId) && !evenIds.includes(oddId));

  const weekB = await send('GET', `/planning/week?weekStart=${oddWeek}&academicYearId=${yearId}`);
  const wednesdayOdd = weekB.body?.days?.[2];
  const oddIds = (wednesdayOdd?.occurrences ?? []).map((o: any) => String(o.seance.id));
  check('odd week shows the odd séance only', oddIds.includes(oddId) && !oddIds.includes(evenId));

  const weekend = await send('GET', `/planning/week?weekStart=${evenWeek}&academicYearId=${yearId}&includeWeekend=true`);
  check('includeWeekend=true → 7 columns', weekend.body?.days?.length === 7);

  const filtered = await send('GET', `/planning/week?weekStart=${evenWeek}&academicYearId=${yearId}&classeId=${CLASSE_A}`);
  const filteredIds = (filtered.body?.days ?? []).flatMap((d: any) => d.occurrences.map((o: any) => String(o.seance.classeId)));
  check('week filters by classe', filteredIds.length > 0 && filteredIds.every((c: string) => c === CLASSE_A));

  // ==========================================================================
  banner('6. Validity window');

  const boundedStart = shiftDays(evenWeek, 21);
  const bounded = await send('POST', '/planning/seances', {
    ...base,
    classeId: 'classe-c',
    professeurId: prof2Id,
    salleId: null,
    dayOfWeek: 4,
    validFrom: boundedStart,
  });
  check('séance with validFrom created', bounded.ok);
  const beforeWindow = await send('GET', `/planning/week?weekStart=${evenWeek}&academicYearId=${yearId}`);
  const thuBefore = (beforeWindow.body?.days?.[3]?.occurrences ?? []).map((o: any) => String(o.seance.id));
  check('a week BEFORE validFrom does not show it', !thuBefore.includes(String(bounded.body?.seance?.id)));
  const afterWindow = await send('GET', `/planning/week?weekStart=${boundedStart}&academicYearId=${yearId}`);
  const thuAfter = (afterWindow.body?.days?.[3]?.occurrences ?? []).map((o: any) => String(o.seance.id));
  check('a week ON/AFTER validFrom shows it', thuAfter.includes(String(bounded.body?.seance?.id)));

  // ==========================================================================
  banner('7. Holiday suppression');

  const mondayDate = String(weekA.body?.days?.[0]?.date ?? '');
  const holidayCreated = await send('POST', '/calendar/events', { title: 'Fête nationale', date: mondayDate, type: 'holiday' });
  check('holiday fixture created', holidayCreated.ok);
  const holidayWeek = await send('GET', `/planning/week?weekStart=${evenWeek}&academicYearId=${yearId}`);
  const holidayDay = holidayWeek.body?.days?.[0];
  check('a holiday is reported on the day', holidayDay?.holiday?.title === 'Fête nationale');
  check('a holiday empties that day', (holidayDay?.occurrences ?? []).length === 0);
  const nextWeekStill = await send('GET', `/planning/week?weekStart=${shiftDays(evenWeek, 14)}&academicYearId=${yearId}`);
  check('the holiday does not affect other weeks', (nextWeekStill.body?.days?.[0]?.occurrences ?? []).length > 0);

  // ==========================================================================
  banner('8. Update');

  const moved = await send('PATCH', `/planning/seances/${seanceId}`, { startTime: '14:00', endTime: '15:30' });
  check('update moves the séance', moved.ok && moved.body?.seance?.startTime === '14:00');
  check('update does not clash with ITSELF', (moved.body?.conflicts?.length ?? 0) === 0);

  const cleared = await send('PATCH', `/planning/seances/${seanceId}`, { professeurId: null });
  check(
    'update can clear the professeur (feedback #27)',
    cleared.ok && cleared.body?.seance?.professeurId === null && cleared.body?.seance?.professeurName === null,
  );
  await send('PATCH', `/planning/seances/${seanceId}`, { professeurId: profId });

  // Move `adjacent` onto the moved séance's room AND time — it keeps its own
  // classe and professeur, so `salle` is the only thing that can clash.
  const intoConflict = { startTime: '14:15', endTime: '15:00', salleId: roomId };
  const clashOnUpdate = await send('PATCH', `/planning/seances/${adjacentId}`, intoConflict);
  check('an update INTO a conflict → 409', clashOnUpdate.status === 409);
  check('the update conflict is the salle', clashOnUpdate.body?.conflicts?.[0]?.kind === 'salle');
  check('a refused update did not write', (await send('GET', `/planning/seances/${adjacentId}`)).body?.seance?.startTime === '10:30');

  const forcedUpdate = await send('PATCH', `/planning/seances/${adjacentId}`, { ...intoConflict, force: true });
  check('force:true on update saves', forcedUpdate.ok && forcedUpdate.body?.seance?.startTime === '14:15');
  await send('PATCH', `/planning/seances/${adjacentId}`, { startTime: '10:30', endTime: '12:00', salleId: room2Id, force: true });

  check('empty patch → 400', (await send('PATCH', `/planning/seances/${seanceId}`, {})).status === 400);
  check('unknown id → 404', (await send('PATCH', '/planning/seances/999999', { startTime: '08:00' })).status === 404);

  // ==========================================================================
  banner('9. Duplicate');

  const dup = await send('POST', `/planning/seances/${seanceId}/duplicate`, { dayOfWeek: 5 });
  check('duplicate to another day → 2xx', dup.ok);
  check('the copy is a NEW row', String(dup.body?.seance?.id ?? '') !== seanceId);
  check('the copy keeps matière/professeur/classe', dup.body?.seance?.matiereId === MATH && dup.body?.seance?.professeurId === profId);
  check('the copy lands on the requested day', dup.body?.seance?.dayOfWeek === 5);
  check(
    'duplicating in place → 409 (it would clash with its own source)',
    (await send('POST', `/planning/seances/${seanceId}/duplicate`, {})).status === 409,
  );

  // ==========================================================================
  banner('10. Cancel / restore one occurrence');

  const targetWeek = await send('GET', `/planning/week?weekStart=${shiftDays(evenWeek, 14)}&academicYearId=${yearId}`);
  const cancelDate = String(targetWeek.body?.days?.[0]?.date ?? '');
  const cancelled = await send('POST', `/planning/seances/${seanceId}/cancel`, { date: cancelDate, reason: 'Professeur absent' });
  check('cancel one date → 2xx', cancelled.ok);

  const afterCancel = await send('GET', `/planning/week?weekStart=${shiftDays(evenWeek, 14)}&academicYearId=${yearId}`);
  const occ = (afterCancel.body?.days?.[0]?.occurrences ?? []).find((o: any) => String(o.seance.id) === seanceId);
  check('the occurrence is still LISTED (not hidden)', !!occ);
  check('the occurrence is flagged cancelled with its reason', occ?.cancelled === true && occ?.cancelReason === 'Professeur absent');

  const otherWeekOcc = (await send('GET', `/planning/week?weekStart=${shiftDays(evenWeek, 28)}&academicYearId=${yearId}`)).body?.days?.[0]?.occurrences?.find(
    (o: any) => String(o.seance.id) === seanceId,
  );
  check('other weeks are unaffected by a per-date cancellation', otherWeekOcc?.cancelled === false);

  check(
    'cancelling a date the séance does not run on → 400',
    (await send('POST', `/planning/seances/${seanceId}/cancel`, { date: shiftDays(cancelDate, 1) })).status === 400,
  );

  await send('POST', `/planning/seances/${seanceId}/restore`, { date: cancelDate });
  const restored = (await send('GET', `/planning/week?weekStart=${shiftDays(evenWeek, 14)}&academicYearId=${yearId}`)).body?.days?.[0]?.occurrences?.find(
    (o: any) => String(o.seance.id) === seanceId,
  );
  check('restore clears the cancellation', restored?.cancelled === false);

  // ==========================================================================
  banner('11. List, filter and delete');

  const listAll = await send('GET', `/planning/seances?academicYearId=${yearId}`);
  check('list is scoped to the academic year', listAll.ok && listAll.body.seances.every((s: any) => String(s.academicYearId) === yearId));
  const byProf = await send('GET', `/planning/seances?academicYearId=${yearId}&professeurId=${profId}`);
  check('list filters by professeur', byProf.body.seances.length > 0 && byProf.body.seances.every((s: any) => String(s.professeurId) === profId));
  const byDay = await send('GET', `/planning/seances?academicYearId=${yearId}&dayOfWeek=2`);
  check('list filters by dayOfWeek', byDay.body.seances.length > 0 && byDay.body.seances.every((s: any) => s.dayOfWeek === 2));

  const before = listAll.body.seances.length;
  const del = await send('DELETE', `/planning/seances/${String(dup.body?.seance?.id)}`);
  check('delete → 2xx', del.ok && del.body?.deleted === true);
  const after = (await send('GET', `/planning/seances?academicYearId=${yearId}`)).body.seances.length;
  check('the deleted séance is gone from the list', after === before - 1);
  check('deleting it again → 404 (soft delete is not re-deletable)', (await send('DELETE', `/planning/seances/${String(dup.body?.seance?.id)}`)).status === 404);
  check('a deleted séance no longer conflicts', (await send('POST', '/planning/seances', { ...base, dayOfWeek: 5 })).ok);

  // ==========================================================================
  banner('12. Time slots (feedback #481)');

  const defaults = await send('GET', '/planning/slots');
  check('with no slot defined, the built-in defaults are offered', defaults.ok && defaults.body.isDefault === true && defaults.body.slots.length === 8);
  check('defaults: 5 weekday slots (08:30–10:00 first) and 3 Saturday slots', defaults.body.slots.filter((x: any) => x.dayGroup === 'weekdays').length === 5 && defaults.body.slots[0].startTime === '08:30' && defaults.body.slots[0].endTime === '10:00' && defaults.body.slots.filter((x: any) => x.dayGroup === 'saturday').length === 3);

  const custom = [
    { label: 'Matin', dayGroup: 'weekdays', startTime: '08:00', endTime: '12:00' },
    { label: 'Après-midi', dayGroup: 'weekdays', startTime: '14:00', endTime: '18:00' },
    { label: 'Samedi', dayGroup: 'saturday', startTime: '09:00', endTime: '12:00' },
  ];
  const saved = await send('PUT', '/planning/slots', { slots: custom });
  check('PUT slots stores the school\'s own list', saved.ok && saved.body.isDefault === false && saved.body.slots.length === 3 && saved.body.slots[0].label === 'Matin');
  const reread = await send('GET', '/planning/slots');
  check('GET slots returns what was saved, ordered per group', reread.body.isDefault === false && reread.body.slots.map((x: any) => `${x.dayGroup}:${x.position}:${x.startTime}`).join(',') === 'weekdays:1:08:00,weekdays:2:14:00,saturday:1:09:00');
  check('overlapping slots in one group → 400', (await send('PUT', '/planning/slots', { slots: [{ label: 'A', dayGroup: 'weekdays', startTime: '08:00', endTime: '10:00' }, { label: 'B', dayGroup: 'weekdays', startTime: '09:30', endTime: '11:00' }] })).status === 400);
  check('end before start → 400', (await send('PUT', '/planning/slots', { slots: [{ label: 'A', dayGroup: 'weekdays', startTime: '10:00', endTime: '09:00' }] })).status === 400);
  check('a malformed time → 400', (await send('PUT', '/planning/slots', { slots: [{ label: 'A', dayGroup: 'weekdays', startTime: '8h', endTime: '9h' }] })).status === 400);
  const stillCustom = await send('GET', '/planning/slots');
  check('a refused save leaves the stored list untouched', stillCustom.body.slots.length === 3);
  const emptied = await send('PUT', '/planning/slots', { slots: [] });
  check('saving an empty list restores the built-in defaults', emptied.ok && emptied.body.isDefault === true && emptied.body.slots.length === 8);
  check('slots need a token → 401', (await fetch(`${B}/planning/slots`)).status === 401);

  // ==========================================================================
  banner('13. Online (Teams) séances');

  const onl = { matiereId: MATH, academicYearId: yearId, dayOfWeek: 6, startTime: '14:00', endTime: '15:00' };
  const online1 = await send('POST', '/planning/seances', { ...onl, professeurId: profId, classeId: CLASSE_A, online: true, salleId: roomId });
  check('an online séance is created with no room, even if one was sent', online1.ok && online1.body.seance.online === true && online1.body.seance.salleId === null);
  check('it displays as "En ligne (Teams)" where a room would be', online1.body.seance.salleName === 'En ligne (Teams)');
  const online2 = await send('POST', '/planning/seances', { ...onl, professeurId: prof2Id, classeId: CLASSE_B, online: true });
  check('two online séances at the same time never clash on a room', online2.ok && online2.body.conflicts.length === 0);
  const prof3Id = String((await send('POST', '/teachers', { name: 'Prof. Bernard', email: 'bernard@planning-e2e.test' })).body?.teacher?.id ?? '');
  const physical = await send('POST', '/planning/seances', { ...onl, professeurId: prof3Id, classeId: 'classe-c', salleId: roomId });
  check('a séance in a real room at the same time is not blocked by online ones', physical.ok && physical.body.seance.online === false && physical.body.seance.salleName === 'E2E Planning Salle 101');
  const dupOnline = await send('POST', `/planning/seances/${online1.body.seance.id}/duplicate`, { dayOfWeek: 5 });
  check('duplicating an online séance keeps it online', dupOnline.ok && dupOnline.body.seance.online === true && dupOnline.body.seance.salleId === null);
  const toRoom = await send('PATCH', `/planning/seances/${online2.body.seance.id}`, { salleId: room2Id });
  check('choosing a room ends "online"', toRoom.ok && toRoom.body.seance.online === false && toRoom.body.seance.salleName !== 'En ligne (Teams)');
  const toOnline = await send('PATCH', `/planning/seances/${physical.body.seance.id}`, { online: true });
  check('switching a séance to online empties its room', toOnline.ok && toOnline.body.seance.online === true && toOnline.body.seance.salleId === null);
  const week = (await send('GET', `/planning/week?weekStart=2026-09-07&academicYearId=${yearId}&includeWeekend=true`)).body;
  const sat = (week.days ?? []).find((d: any) => d.dayOfWeek === 6);
  check('the weekly grid carries the online flag', !!sat && sat.occurrences.some((o: any) => o.seance.online === true));

  } finally {
    // Always run, pass or fail: acme is the shared demo tenant and must never be
    // left carrying this suite's fixtures or an escalated tier. Everything is
    // deleted by PREDICATE, not by id, so a run that died mid-way still cleans up.
    await db.tenantQueryForTenant(TENANT, 'DELETE FROM planning__seance_exception');
    await db.tenantQueryForTenant(TENANT, 'DELETE FROM planning__seance');
    await db.tenantQueryForTenant(TENANT, 'DELETE FROM planning__slot');
    await db.tenantQueryForTenant(TENANT, "DELETE FROM scheduling__calendar_event WHERE title = 'Fête nationale'");
    await db.tenantQueryForTenant(TENANT, "DELETE FROM scheduling__academic_year WHERE name LIKE 'E2E Planning %'");
    await db.tenantQueryForTenant(TENANT, "DELETE FROM scheduling__room WHERE code LIKE 'E2E-PLAN-%'");
    await db.tenantQueryForTenant(TENANT, "DELETE FROM teachers__teacher WHERE email LIKE '%@planning-e2e.test'");
    await repo.updateSubscription(TENANT, originalTier);
  }

  // ==========================================================================
  banner('Summary');
  const failed = Object.entries(results).filter(([, ok]) => !ok);
  console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
  for (const [criterion] of failed) console.log(`✗ ${criterion}`);
  await app.close();
  if (failed.length) process.exit(1);
  console.log('\n✅ PLANNING E2E VERIFIED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
