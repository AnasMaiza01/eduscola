import 'reflect-metadata';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client } from 'pg';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  PluginRuntime,
  LocalWorkerService,
  LocalSetupService,
} from '@eduscola/core';
import { assertLocalCoreConfig } from '@eduscola/bus';
import { uploadFile, getFileUrl } from '../../core/src/lib/storage';
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import courses from '@eduscola/plugin-courses';
import classes from '@eduscola/plugin-classes';
import programs from '@eduscola/plugin-programs';
import modules from '@eduscola/plugin-modules';
import payments from '@eduscola/plugin-payments';
import blog from '@eduscola/plugin-blog';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Local installation, on a database created for this run.
 * The hosted databases (eduscola2, eduscola2_prod) are never opened.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const ISOLATED_DB = 'eduscola2_local_phase1';
const PORT = Number(process.env.E2E_LOCAL_PORT ?? 4191);
const ADMIN_EMAIL = 'owner@local-school.test';
const ADMIN_PASSWORD = 'Local-Admin-1';
const TEACHER_EMAIL = 'teacher@local-school.test';
const TEACHER_PASSWORD = 'Teacher-local-1';
const STUDENT_EMAIL = 'ada@local-school.test';

const results: Record<string, boolean> = {};
function check(name: string, ok: boolean) {
  results[name] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${name}`);
}

function withDatabase(raw: string, name: string): string {
  const url = new URL(raw);
  url.pathname = `/${name}`;
  return url.toString();
}

function assertIsolatedName(name: string): void {
  if (name === 'eduscola2' || name === 'eduscola2_prod') throw new Error('isolated database name is not isolated');
}

function sqlIdent(value: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) throw new Error('refusing an unsafe database identifier');
  return value;
}

/**
 * Create or drop the isolated database as the local Postgres superuser, or through
 * E2E_PG_ADMIN_URL (the throwaway server of scripts/ci-e2e-shard.mjs, whose role is one).
 * The application role on this machine cannot create databases. The new
 * database is owned by that role. eduscola2 and eduscola2_prod are never named.
 */
function psqlAdmin(sql: string): void {
  const adminUrl = process.env.E2E_PG_ADMIN_URL;
  const args = ['-d', adminUrl ?? 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql];
  const result = adminUrl
    ? spawnSync('psql', args, { encoding: 'utf8' })
    : spawnSync('sudo', ['-n', '-u', 'postgres', 'psql', ...args], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || 'psql failed').trim().slice(-500));
  }
}

function recreateDatabase(sourceUrl: string): void {
  const role = sqlIdent(decodeURIComponent(new URL(sourceUrl).username));
  const db = sqlIdent(ISOLATED_DB);
  psqlAdmin(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}' AND pid <> pg_backend_pid()`);
  psqlAdmin(`DROP DATABASE IF EXISTS ${db}`);
  psqlAdmin(`CREATE DATABASE ${db} OWNER ${role}`);
}

function dropDatabase(): void {
  const db = sqlIdent(ISOLATED_DB);
  psqlAdmin(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}' AND pid <> pg_backend_pid()`);
  psqlAdmin(`DROP DATABASE IF EXISTS ${db}`);
}

async function boot(): Promise<{ app: Awaited<ReturnType<typeof NestFactory.create>>; base: string }> {
  const app = await NestFactory.create(TestBackendModule, { logger: ['error', 'warn'] });
  await app.get(MigrationRunner).runControlPlane();
  const runtime = app.get(PluginRuntime);
  for (const plugin of [students, teachers, courses, classes, programs, modules, payments, blog]) {
    await runtime.register(plugin);
  }
  runtime.validateRegistry();
  await app.get(LocalSetupService).ensureSetupToken();
  await app.listen(PORT, '127.0.0.1');
  return { app, base: `http://127.0.0.1:${PORT}` };
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const sourceUrl = process.env.DATABASE_URL;
  if (!sourceUrl) throw new Error('DATABASE_URL must be set so the isolated database can be created on the same server');
  const sourceName = new URL(sourceUrl).pathname.replace(/^\//, '');
  if (sourceName === 'eduscola2_prod') throw new Error('refusing to run from the production database URL');
  assertIsolatedName(ISOLATED_DB);

  const dataDir = mkdtempSync(join(tmpdir(), 'eduscola-local-e2e-'));
  const isolatedUrl = withDatabase(sourceUrl, ISOLATED_DB);
  console.log(`isolated database: ${ISOLATED_DB} (data dir ${dataDir})`);

  process.env.EDUSCOLA_DEPLOYMENT = 'local';
  process.env.DATABASE_URL = isolatedUrl;
  process.env.MIGRATOR_DATABASE_URL = isolatedUrl;
  process.env.LOCAL_DATA_DIR = dataDir;
  process.env.EDUSCOLA_INSTALL_DIR = process.cwd();
  process.env.AUTH_SECRET = 'local-e2e-auth-secret-32chars-min';
  process.env.DATA_ENCRYPTION_KEY = 'local-e2e-data-key-32-characters';
  process.env.ENCRYPTION_AT_REST = 'true';
  process.env.LOCAL_SUBSCRIPTION_TIER = 'enterprise';
  process.env.EVENT_TRANSPORT = 'memory';
  process.env.TENANT_SUBDOMAINS = 'false';
  process.env.GATEWAY_PORT = String(PORT);
  process.env.PUBLIC_APP_URL = `http://127.0.0.1:${PORT}`;
  process.env.STORAGE_DRIVER = 'local';
  // Empty, not deleted: Nest's config loader reads .env again and would
  // refill a missing key. An empty value stays empty and stays falsy.
  process.env.REDIS_URL = '';
  process.env.BREVO_API_KEY = '';
  process.env.MAIL_HOST = '';
  process.env.SENTRY_DSN = '';
  process.env.ANTHROPIC_API_KEY = '';
  delete process.env.LOCAL_ALLOW_PUBLIC_REGISTER;
  delete process.env.PASSWORD_POLICY;
  delete process.env.ADMIN_EMAIL_VERIFICATION_ENFORCED;
  delete process.env.EMAIL_VERIFICATION_ENFORCED;
  delete process.env.RATE_LIMIT;
  delete process.env.CSRF_ORIGIN_CHECK;
  process.env.YEAR_SCHEMAS = 'false';
  assertLocalCoreConfig();

  await recreateDatabase(sourceUrl);

  let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  const base = `http://127.0.0.1:${PORT}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const get = (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers });

  try {
    app = (await boot()).app;
    const token = readFileSync(join(dataDir, 'setup-token'), 'utf8').trim();
    check('setup token file exists and is not a default password', token.length >= 64 && !token.includes('admin'));

    const health = await (await get('/health')).json() as { status?: string; services?: Record<string, string> };
    const healthOk = health.status === 'ok' && health.services?.database === 'ok' && health.services?.deployment === 'local' && health.services?.storage === 'local' && health.services?.jobs === 'local';
    if (!healthOk) console.log(`  health body: ${JSON.stringify(health)}`);
    check('health reports database, local deployment, local storage and local jobs', healthOk);

    const open = await (await get('/setup/status')).json() as { setupRequired?: boolean; completed?: boolean; deployment?: string };
    check('setup is required on an empty database', open.deployment === 'local' && open.setupRequired === true && open.completed === false);

    const weak = await post('/setup', { setupToken: token, institutionName: 'Local School', institutionCode: 'local_school', adminEmail: ADMIN_EMAIL, adminPassword: 'password' });
    check('weak or common password is rejected', weak.status === 400);

    const missingToken = await post('/setup', { institutionName: 'Local School', institutionCode: 'local_school', adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD });
    check('setup without the token is rejected', missingToken.status === 401);

    const created = await post('/setup', {
      setupToken: token,
      institutionName: 'Local School',
      institutionCode: 'local_school',
      adminEmail: ADMIN_EMAIL,
      adminPassword: ADMIN_PASSWORD,
      adminFullName: 'Local Owner',
    }, { 'X-Setup-Token': token });
    const createdBody = await created.json() as { tenantId?: string; role?: string; message?: string };
    if (created.status !== 201) console.log(`  setup status ${created.status}: ${createdBody.message ?? ''}`);
    check('setup creates the school and its administrator', created.status === 201 && createdBody.tenantId === 'local_school' && createdBody.role === 'Admin');

    const again = await post('/setup', {
      setupToken: token,
      institutionName: 'Other',
      institutionCode: 'other_school',
      adminEmail: 'other@local-school.test',
      adminPassword: ADMIN_PASSWORD,
    });
    if (again.status !== 409) console.log(`  second setup status ${again.status}: ${JSON.stringify(await again.json()).slice(0, 300)}`);
    check('setup cannot be run a second time', again.status === 409);

    const registered = await post('/auth/register', { email: 'new@local-school.test', password: ADMIN_PASSWORD, tenantName: 'Another', tenantCode: 'another_school' });
    check('public registration is closed', registered.status === 403);

    const badLogin = await post('/auth/login', { email: ADMIN_EMAIL, password: 'wrong-password', tenantCode: 'local_school' });
    check('wrong password is rejected', badLogin.status === 401);

    const login = await post('/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: 'local_school' });
    const loginBody = await login.json() as { token?: string; user?: { role?: string; tenantId?: string } };
    const adminToken = loginBody.token ?? '';
    check('administrator can sign in', login.ok && adminToken.split('.').length === 3 && loginBody.user?.role === 'Admin' && loginBody.user?.tenantId === 'local_school');
    const authz = { Authorization: `Bearer ${adminToken}` };

    const rolesRes = await get('/roles', authz);
    const rolesBody = await rolesRes.json() as { roles?: Array<{ id: string; name: string }> };
    const teacherRole = rolesBody.roles?.find((role) => role.name === 'Teacher');
    check('default roles exist', rolesRes.status === 200 && ['Admin', 'Manager', 'Teacher', 'Student'].every((name) => rolesBody.roles?.some((role) => role.name === name)));

    const teacher = await post('/users', { email: TEACHER_EMAIL, password: TEACHER_PASSWORD, roleId: teacherRole?.id, fullName: 'Local Teacher' }, authz);
    check('administrator can create a teacher account', teacher.status === 201);
    const teacherLogin = await post('/auth/login', { email: TEACHER_EMAIL, password: TEACHER_PASSWORD, tenantCode: 'local_school' });
    const teacherToken = ((await teacherLogin.json()) as { token?: string }).token ?? '';
    const teacherRoles = await get('/roles', { Authorization: `Bearer ${teacherToken}` });
    check('a teacher cannot administer roles', teacherLogin.ok && teacherRoles.status === 403);

    const anonStudents = await get('/students');
    check('students require a session', anonStudents.status === 401);
    const student = await post('/students', { gender: 'F', name: 'Ada Lovelace', email: STUDENT_EMAIL }, authz);
    const studentBody = await student.json() as { student?: { id?: string; name?: string } };
    check('administrator can create a student', student.ok && studentBody.student?.name === 'Ada Lovelace' && !!studentBody.student?.id);
    const listed = await (await get('/students', authz)).json() as { students?: Array<{ email?: string }> };
    check('the student is listed for this school', !!listed.students?.some((row) => row.email === STUDENT_EMAIL));

    const plugins = await (await get('/administration/marketplace', authz)).json() as { plugins?: Array<{ id: string; installationStatus: string }> };
    check('starter plugins are enabled', plugins.plugins?.some((plugin) => plugin.id === 'students' && plugin.installationStatus === 'enabled') === true);
    const installBlog = await post('/administration/marketplace/blog/install', {}, authz);
    const activateBlog = await post('/administration/marketplace/blog/activate', {}, authz);
    check('a bundled plugin can be activated offline', installBlog.ok && activateBlog.ok);

    await uploadFile('local_school/notes/welcome.txt', Buffer.from('kept-locally'), 'text/plain');
    const fileUrl = new URL(await getFileUrl('local_school/notes/welcome.txt', 120));
    const downloaded = await get(`${fileUrl.pathname}${fileUrl.search}`);
    check('local file download requires the token and returns the bytes', downloaded.status === 200 && (await downloaded.text()) === 'kept-locally');
    const forged = await get('/storage/object?token=not-a-token');
    check('a forged file token is rejected', forged.status === 404);

    const worker = app.get(LocalWorkerService);
    const jobId = await worker.enqueue('email', { to: ADMIN_EMAIL, subject: 'offline', text: 'hello from the local worker' });
    await worker.processOnce();
    const job = await worker.get(jobId);
    check('background job completes without Redis and is stored on disk', job?.status === 'done' && (job.result as { transported?: boolean })?.transported === false);

    await app.close();

    const backup = spawnSync(process.execPath, ['deploy/local/backup.mjs'], {
      cwd: process.cwd(),
      env: process.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const backupDir = (backup.stdout || '').trim().split('\n').pop() ?? '';
    if (backup.status !== 0) console.log(`  backup stderr: ${(backup.stderr || '').slice(-500)}`);
    check('backup writes a dump outside the application directory', backup.status === 0 && backupDir.startsWith(dataDir) && !backupDir.startsWith(process.cwd()));

    const mutated = new Client({ connectionString: isolatedUrl });
    await mutated.connect();
    await mutated.query(`SET search_path TO t_local_school`);
    await mutated.query('DELETE FROM students__student');
    await mutated.end();
    rmSync(join(dataDir, 'files'), { recursive: true, force: true });

    const restore = spawnSync(process.execPath, ['deploy/local/restore.mjs', '--from', backupDir, '--yes'], {
      cwd: process.cwd(),
      env: process.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (restore.status !== 0) console.log(`  restore stderr: ${(restore.stderr || '').slice(-500)}`);
    check('restore command finishes', restore.status === 0);

    app = (await boot()).app;
    const loginAgain = await post('/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: 'local_school' });
    const tokenAgain = ((await loginAgain.json()) as { token?: string }).token ?? '';
    const listedAgain = await (await get('/students', { Authorization: `Bearer ${tokenAgain}` })).json() as { students?: Array<{ email?: string }> };
    check('sign-in and the student survive a restart and a restore', loginAgain.ok && !!listedAgain.students?.some((row) => row.email === STUDENT_EMAIL));
    const fileAgainUrl = new URL(await getFileUrl('local_school/notes/welcome.txt', 120));
    const fileAgain = await get(`${fileAgainUrl.pathname}${fileAgainUrl.search}`);
    check('the restored file is readable after restart', fileAgain.status === 200 && (await fileAgain.text()) === 'kept-locally');

    const done = await app.get(LocalWorkerService).get(jobId);
    check('the finished job is still on disk after restart', done?.status === 'done');
  } finally {
    await app?.close().catch(() => undefined);
    try {
      dropDatabase();
    } catch (err) {
      console.error('drop database failed', (err as Error).message);
    }
    rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = Object.entries(results).filter(([, ok]) => !ok);
  console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
  if (failed.length) {
    for (const [name] of failed) console.error(`failed: ${name}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
