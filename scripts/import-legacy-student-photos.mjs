#!/usr/bin/env node
/**
 * import-legacy-student-photos.mjs — bring the old iTeam application's student
 * photos into EduScola.
 *
 *   node scripts/import-legacy-student-photos.mjs            # DRY RUN
 *   node scripts/import-legacy-student-photos.mjs --apply
 *   node scripts/import-legacy-student-photos.mjs --apply --source /path/to/uploads/photos
 *
 * Env: GATEWAY_URL (default http://localhost:4020), TENANT (default
 * iteam_university), ADMIN_PASSWORD | AUTH_SECRET — neither has a default, same
 * rule as every other script here.
 *
 * WHAT THIS IS FIXING
 *
 * `students__student.photo` arrived with the iTeam database-parity import and
 * 21 rows in iteam_university still hold values like
 * `/uploads/photos/student_8677_1769083707402.jpg`. Those are filesystem paths
 * from the OLD application — this one has never served that directory, so the
 * values point at nothing and every read path in EduScola treats them as "no
 * photo" (see isStoredStudentPhoto in the contract). The files themselves are
 * still on the box, under the legacy app's upload directory; this walks the
 * paths the database recorded, reads the real file behind each one, and stores
 * it as a proper photo.
 *
 * A path whose file is missing is REPORTED, never guessed at and never cleared:
 * the recorded path is the only evidence of what that student's photo was, and
 * a run against the wrong --source must not destroy it.
 *
 * Drives the HTTP API rather than SQL, for the reasons every importer here
 * does: the validation, the tenant scoping and the audit trail all apply, and a
 * token minted for one tenant cannot reach another.
 *
 * Resizing is ImageMagick's (`convert`, already installed — the same shell-out
 * posture as the LibreOffice document renderer). The browser normally does this
 * with its own canvas, which is not available to a CLI, and adding a native
 * image dependency to the repo for a one-off backfill is the worse trade.
 *
 * Idempotent: a second --apply run reports every row as unchanged.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:4020';
const TENANT = (process.env.TENANT ?? 'iteam_university').replace(/-/g, '_'); // people type the hyphen form (iteam-university)
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@iteam.tn';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const APPLY = process.argv.includes('--apply');

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
/** Where the legacy application kept its uploads. */
const SOURCE = arg('source', '/root/iteam/backend/uploads/photos');

/** Mirrors STUDENT_PHOTO_SIZE / STUDENT_PHOTO_THUMB_SIZE in the contract. */
const PHOTO_SIZE = 320;
const THUMB_SIZE = 96;

if (!ADMIN_PASSWORD && !process.env.AUTH_SECRET) {
  console.error('set ADMIN_PASSWORD or AUTH_SECRET — neither has a default');
  process.exit(1);
}

let TOKEN = null;
async function api(method, route, body) {
  const res = await fetch(`${GATEWAY}${route}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      'X-Tenant-Code': TENANT,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${route} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

/**
 * Square centre-crop to `size`, re-encoded as JPEG — the same geometry the
 * browser produces (see utils/studentPhoto.ts). The legacy photos are 227×469
 * portraits, so "cover, centred" is exactly the case this has to get right.
 */
function square(file, size, quality) {
  const out = path.join(os.tmpdir(), `eduscola-photo-${process.pid}-${size}.jpg`);
  execFileSync('convert', [
    `${file}[0]`, // [0] — take the first frame, so a multi-frame file cannot expand into many
    '-auto-orient', // honour the EXIF rotation before it is stripped
    '-resize', `${size}x${size}^`,
    '-gravity', 'center',
    '-extent', `${size}x${size}`,
    '-background', 'white',
    '-flatten', // JPEG has no alpha: composite transparency onto white, not black
    '-strip', // drop EXIF, including the GPS tags a phone camera writes
    '-quality', String(quality),
    out,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const dataUri = `data:image/jpeg;base64,${fs.readFileSync(out).toString('base64')}`;
  fs.unlinkSync(out);
  return dataUri;
}

(async () => {
  console.log(`\n  Legacy student photos — tenant ${TENANT} @ ${GATEWAY}`);
  console.log(`  source: ${SOURCE}`);
  console.log(`  mode:   ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}\n`);

  if (TENANT !== 'iteam_university') {
    // Same refusal as the other iTeam importers: this data belongs to one school.
    console.error(`  refusing to run against '${TENANT}' — legacy photos exist only for iteam_university`);
    process.exit(1);
  }
  try {
    execFileSync('convert', ['-version'], { stdio: 'ignore' });
  } catch {
    console.error('  ImageMagick `convert` is not on PATH — install imagemagick and retry');
    process.exit(1);
  }

  if (ADMIN_PASSWORD) {
    const login = await api('POST', '/auth/login', { username: ADMIN_EMAIL, password: ADMIN_PASSWORD, tenantCode: TENANT });
    TOKEN = login.token ?? login.accessToken;
  } else {
    const jwt = require('jsonwebtoken');
    TOKEN = jwt.sign(
      { userId: 'legacy-photo-import-cli', email: ADMIN_EMAIL, tenantId: TENANT, role: 'Admin' },
      process.env.AUTH_SECRET,
      { algorithm: 'HS256', expiresIn: 1800 },
    );
  }

  // The export is the only read that carries every column; `list` deliberately
  // does not (see the students plugin). It no longer carries the photo BYTES
  // either — but it does carry `photo`'s legacy path, which is what we need.
  const { students } = await api('GET', '/students/export');
  const candidates = students.filter((s) => typeof s.photo === 'string' && s.photo.startsWith('/uploads/'));
  console.log(`  ${students.length} students, ${candidates.length} carrying a legacy photo path\n`);

  let imported = 0, unchanged = 0, missing = 0, failed = 0;
  for (const s of candidates) {
    const file = path.join(SOURCE, path.basename(s.photo));
    const label = `#${s.id} ${s.name}`;
    if (!fs.existsSync(file)) {
      missing++;
      console.log(`  ~ ${label}: file not found (${path.basename(s.photo)}) — left as-is`);
      continue;
    }
    if (s.has_photo) {
      // Already imported by an earlier run: `photo` now holds a data URI, so it
      // would not have matched the /uploads/ filter — belt and braces.
      unchanged++;
      continue;
    }
    try {
      const photo = square(file, PHOTO_SIZE, 82);
      const thumbnail = square(file, THUMB_SIZE, 72);
      const kb = Math.round(photo.length / 1024);
      if (APPLY) await api('POST', `/students/${s.id}/photo`, { photo, thumbnail });
      imported++;
      console.log(`  ${APPLY ? '+' : '·'} ${label}: ${path.basename(file)} → ${kb} KB`);
    } catch (err) {
      failed++;
      console.log(`  ! ${label}: ${err.message.split('\n')[0]}`);
    }
  }

  console.log(
    `\n  ${APPLY ? 'imported' : 'would import'}: ${imported}   unchanged: ${unchanged}   file missing: ${missing}   failed: ${failed}`,
  );
  if (!APPLY && imported > 0) console.log('  re-run with --apply to write.\n');
  else console.log('');
  if (failed > 0) process.exit(1);
})().catch((err) => {
  console.error(`\n  ${err.message}\n`);
  process.exit(1);
});
