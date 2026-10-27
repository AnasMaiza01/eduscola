#!/usr/bin/env node
/**
 * seed-demo-parents.mjs — create DEMO parent accounts for a cohort's students.
 *
 *   node scripts/seed-demo-parents.mjs --cohort "ING TC 1ère -2 2024 - 2025"
 *   node scripts/seed-demo-parents.mjs --cohort "…" --remove     # undo
 *
 * WHY THIS EXISTS: the iTeam import carries no parent information at all — 0 of
 * 2041 students have a parent_email, 0 a mother_name, 1 a father_name, and the
 * same is true in the Audexy source. So there is nothing to derive real parents
 * from. These rows are INVENTED so the Parent role can be demonstrated, and they
 * are deliberately easy to spot and to delete:
 *
 *   name   "Parent of <Student Name>"
 *   email  parent.<studentId>@<DEMO_DOMAIN>
 *
 * `--remove` deletes exactly the accounts matching that email pattern for the
 * cohort, and nothing else.
 *
 * It drives the HTTP API rather than writing SQL, so the "a parent must be
 * linked to at least one student" rule, the tenant scoping and the plugin's
 * events all apply — a SQL insert would bypass every one of them.
 */
const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4020';
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'anas.maiza@iteam-univ.tn';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const DEMO_DOMAIN = process.env.DEMO_DOMAIN ?? 'demo.iteam-univ.tn';
/**
 * The password every seeded demo parent shares. Env-only, with NO default:
 * a literal here is a real, working credential for live accounts on the demo
 * tenant, and committing one publishes it to everyone with repo access.
 * Must satisfy PASSWORD_POLICY=strict (16+ characters).
 */
const DEMO_PASSWORD = process.env.DEMO_PASSWORD;

const args = process.argv.slice(2);
const argOf = (flag) => { const i = args.indexOf(flag); return i === -1 ? null : args[i + 1]; };
const COHORT = argOf('--cohort');
const REMOVE = args.includes('--remove');
const LIMIT = Number(argOf('--limit') ?? 0);

if (!COHORT) { console.error('--cohort "<name>" is required'); process.exit(1); }
if (!ADMIN_PASSWORD) { console.error('ADMIN_PASSWORD env var is required'); process.exit(1); }
if (!REMOVE && !DEMO_PASSWORD) {
  console.error('DEMO_PASSWORD env var is required (16+ chars for PASSWORD_POLICY=strict)');
  process.exit(1);
}
if (DEMO_PASSWORD && DEMO_PASSWORD.length < 16) {
  console.error('DEMO_PASSWORD must be at least 16 characters (PASSWORD_POLICY=strict)');
  process.exit(1);
}

/**
 * Prod runs with RATE_LIMIT=true and this script is a burst of writes, so it
 * paces itself and retries a 429. Without this the parent ROW is created and the
 * login call is throttled away — leaving an account that exists but cannot sign
 * in, which is the one outcome worse than not creating it.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PACE_MS = Number(process.env.PACE_MS ?? 250);

const H = (tok) => ({ 'Content-Type': 'application/json', 'X-Tenant-Code': TENANT, ...(tok ? { Authorization: `Bearer ${tok}` } : {}) });
async function api(method, path, tok, body, attempt = 0) {
  const r = await fetch(`${GATEWAY}${path}`, { method, headers: H(tok), ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const json = await r.json().catch(() => ({}));
  if (r.status === 429 && attempt < 5) {
    await sleep(1000 * (attempt + 1)); // linear backoff; the bucket refills with time
    return api(method, path, tok, body, attempt + 1);
  }
  return { status: r.status, ok: r.ok, body: json };
}

const main = async () => {
  const login = await api('POST', '/auth/login', null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  if (!login.ok) { console.error('admin login failed:', login.body?.message ?? login.status); process.exit(1); }
  const tok = login.body.token;

  const cohortsRes = await api('GET', '/classes/cohorts', tok);
  if (!cohortsRes.ok) { console.error('could not read cohorts:', cohortsRes.body?.message ?? cohortsRes.status); process.exit(1); }
  const cohort = (cohortsRes.body.cohorts ?? []).find((c) => String(c.name).trim() === COHORT.trim());
  if (!cohort) { console.error(`cohort not found: ${COHORT}`); process.exit(1); }

  const studentsRes = await api('GET', '/students', tok);
  if (!studentsRes.ok) { console.error('could not read students'); process.exit(1); }
  let students = (studentsRes.body.students ?? []).filter((s) => String(s.class_id) === String(cohort.id));
  if (LIMIT > 0) students = students.slice(0, LIMIT);
  if (students.length === 0) { console.error('no students in that cohort'); process.exit(1); }
  console.log(`cohort "${cohort.name}" → ${students.length} student(s)`);

  const emailFor = (s) => `parent.${s.id}@${DEMO_DOMAIN}`;
  const existing = (await api('GET', '/parents', tok)).body.parents ?? [];
  const byEmail = new Map(existing.map((p) => [String(p.email).toLowerCase(), p]));

  let created = 0, skipped = 0, removed = 0;
  const errors = [];

  for (const s of students) {
    const email = emailFor(s).toLowerCase();
    if (REMOVE) {
      const p = byEmail.get(email);
      if (!p) { skipped++; continue; }
      const del = await api('DELETE', `/parents/${p.id}`, tok);
      if (del.ok) removed++; else errors.push(`${email}: ${del.body?.message ?? del.status}`);
      continue;
    }
    const already = byEmail.has(email);
    if (!already) {
      // Parent + first link in one call — the API rejects a childless parent.
      const res = await api('POST', '/parents', tok, {
        name: `Parent of ${s.name}`,
        email,
        studentIds: [String(s.id)],
      });
      if (!res.ok) { errors.push(`${email}: ${res.body?.message ?? res.status}`); continue; }
      created++;
    } else {
      skipped++;
    }
    // ALWAYS (re)assert the login, even for a parent that already existed: an
    // earlier run may have created the row and then been rate-limited out of
    // this call. set-password creates or updates, so it is safe to repeat.
    const pw = await api('POST', '/auth/admin/set-password', tok, {
      email, newPassword: DEMO_PASSWORD, role: 'Parent', fullName: `Parent of ${s.name}`,
    });
    if (!pw.ok) errors.push(`${email}: login not set: ${pw.body?.message ?? pw.status}`);
    await sleep(PACE_MS);
  }

  console.log(REMOVE
    ? `\nremoved ${removed}, not present ${skipped}`
    : `\ncreated ${created}, already existed ${skipped}`);
  if (errors.length) {
    console.log(`errors (${errors.length}):`);
    for (const e of errors.slice(0, 10)) console.log('  ' + e);
  }
  if (!REMOVE && created > 0) {
    console.log(`\nsign in as any of them with password: ${DEMO_PASSWORD}`);
    console.log(`e.g. ${emailFor(students[0])}`);
  }
};

main().catch((e) => { console.error(e); process.exit(1); });
