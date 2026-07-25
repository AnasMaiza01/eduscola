import { test as setup } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { seed } from '../utils/seed';
import { FIXTURE_FILE } from '../fixtures/auth';

/**
 * Runs once before every UI run (a Playwright "setup project", so it is
 * guaranteed to run after the webServers are up). Wipes and rebuilds the test
 * tenant — this is what makes the suite idempotent — and writes the seeded ids
 * to disk for the specs to read.
 */
setup('wipe + seed the test tenant', async () => {
  setup.setTimeout(120_000); // first run also migrates a fresh database
  const result = await seed();
  mkdirSync(join(FIXTURE_FILE, '..'), { recursive: true });
  writeFileSync(
    FIXTURE_FILE,
    JSON.stringify(
      {
        adminUserId: result.adminUserId,
        teacherUserId: result.teacherUserId,
        studentUserId: result.studentUserId,
        managerUserId: result.managerUserId,
        parentUserId: result.parentUserId,
        superAdminUserId: result.superAdminUserId,
        teachers: result.teachers,
        students: result.students,
        classes: result.classes,
        courses: result.courses,
        parent: result.parent,
        room: result.room,
        program: result.program,
        applicant: result.applicant,
        documentType: result.documentType,
        documentRequest: result.documentRequest,
        internship: result.internship,
      },
      null,
      2,
    ),
  );
});
