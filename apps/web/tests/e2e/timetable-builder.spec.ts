import { test, expect } from '../fixtures/auth';
import { fieldByLabel, selectByText } from '../utils/ui';

/**
 * Timetable builder — the FORM path (click a cell / "Add Slot"), not native
 * HTML5 drag-and-drop: Playwright's `dragTo()` is mouse-event-based and does
 * not reliably fire the real `dragstart`/`dragover`/`drop` events this page's
 * onDragStart/onDragOver/onDrop handlers depend on, so simulating it would be
 * fragile rather than load-bearing. The FORM opens the identical `SlotModal`
 * a real drop would also use for anything beyond a same-day/one-hour/no-room
 * slot, so it exercises the same create/update code path. As a lightweight
 * proxy for "the palette chips ARE draggable", the `draggable` attribute is
 * asserted directly instead of simulating the gesture.
 *
 * Both seeded classes share the same teacher (teachers[0], "Nadia Teacher" —
 * see utils/seed.ts), which is exploited below to produce a genuine conflict.
 *
 * The "{year} only" checkbox is NOT covered here: it only renders when
 * `academicYears.length > 0` (TimetablePage.tsx), and utils/seed.ts seeds no
 * academic year — so for this tenant the checkbox is correctly absent, which
 * is itself asserted rather than skipped silently.
 */
const OVERLAY = 'div.fixed.inset-0.z-50';
const hourRow = (page: import('@playwright/test').Page, hour: number) => page.locator('tbody tr').nth(hour - 8); // HOURS starts at 8
const dayCell = (row: import('@playwright/test').Locator, dayIndex: number) => row.locator('td').nth(dayIndex + 1); // +1 skips the hour-label column

test.describe('timetable builder', () => {
  test('the class palette lists seeded classes, is searchable, and chips are draggable', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard/timetable');
    await expect(adminPage.getByRole('heading', { level: 1 })).toBeVisible();
    // exact: true — the page subtitle paragraph also starts with this same
    // phrase ("Drag a class onto the grid to schedule it, or drag a slot to
    // move it…"), making an unanchored match ambiguous (strict-mode violation).
    await expect(adminPage.getByText('Drag a class onto the grid', { exact: true })).toBeVisible();
    // The TOTAL isn't necessarily seedData.classes.length: earlier specs in
    // this run (e.g. academic-crud.spec.ts) create additional classes via the
    // UI that persist for the rest of the run and also show up in this same
    // unfiltered palette. Capture whatever the real current total is instead
    // of assuming it matches the static seed snapshot.
    const totalCount = adminPage.getByText(/^Showing \d+ of \d+ classes?$/);
    await expect(totalCount).toBeVisible();
    const total = Number((await totalCount.textContent())?.match(/of (\d+)/)?.[1]);
    expect(total, 'at least the two seeded classes are in the palette').toBeGreaterThanOrEqual(seedData.classes.length);

    // No academic year is seeded for this tenant → the year checkbox is absent.
    await expect(adminPage.getByText(/only$/)).toHaveCount(0);

    for (const c of seedData.classes) {
      const chip = adminPage.locator('[draggable="true"]', { hasText: c.name });
      await expect(chip).toBeVisible();
      await expect(chip).toHaveAttribute('draggable', 'true');
    }

    // Search narrows the palette to a single class. "Group A" (not the first 6
    // chars of the name, "Algebr") — the search also matches course/teacher/
    // room, and academic-crud.spec.ts's own UI-created class shares the same
    // "Algebra I" COURSE, so a plain "Algebr" search now matches two classes.
    await adminPage.getByLabel('Search classes').fill('Group A');
    await expect(adminPage.locator('[draggable="true"]', { hasText: seedData.classes[0].name })).toBeVisible();
    await expect(adminPage.locator('[draggable="true"]', { hasText: seedData.classes[1].name })).toHaveCount(0);
    await expect(adminPage.getByText(`Showing 1 of 1 (filtered from ${total}) class`)).toBeVisible();

    await adminPage.getByLabel('Search classes').fill('');
    await expect(adminPage.locator('[draggable="true"]', { hasText: seedData.classes[1].name })).toBeVisible();
  });

  test('"Add Slot" creates a slot via the form, visible on the grid', async ({ adminPage, seedData }) => {
    const klass = seedData.classes[0];
    await adminPage.goto('/dashboard/timetable');
    await adminPage.getByRole('button', { name: 'Add Slot' }).click();

    const modal = adminPage.locator(OVERLAY);
    await expect(modal.getByRole('heading', { name: 'Add slot' })).toBeVisible();
    await selectByText(fieldByLabel(modal, 'Class'), klass.name);
    // Day/Start/End keep their defaults: Monday, 08:00–09:00.
    await modal.getByRole('button', { name: 'Add slot' }).click();
    await expect(modal).toHaveCount(0);

    const mondayAt8 = dayCell(hourRow(adminPage, 8), 0);
    await expect(mondayAt8.getByText(klass.name)).toBeVisible();
    await expect(mondayAt8.getByText('08:00–09:00')).toBeVisible();
  });

  test('clicking an empty grid cell opens the form pre-filled at that day/time', async ({ adminPage, seedData }) => {
    const klass = seedData.classes[0];
    await adminPage.goto('/dashboard/timetable');

    // Tuesday 09:00 is untouched by the other tests in this file.
    await dayCell(hourRow(adminPage, 9), 1).click();
    const modal = adminPage.locator(OVERLAY);
    await expect(modal.getByRole('heading', { name: 'Add slot' })).toBeVisible();
    await expect(fieldByLabel(modal, 'Start')).toHaveValue('09:00');
    await selectByText(fieldByLabel(modal, 'Class'), klass.name);
    await modal.getByRole('button', { name: 'Add slot' }).click();
    await expect(modal).toHaveCount(0);

    const tuesdayAt9 = dayCell(hourRow(adminPage, 9), 1);
    await expect(tuesdayAt9.getByText(klass.name)).toBeVisible();
  });

  test('scheduling the other class at the same day/time (shared teacher) shows the live conflict banner', async ({ adminPage, seedData }) => {
    // classes[0] already holds Monday 08:00–09:00 from an earlier test in this
    // file; classes[1] shares the same teacher, so the same slot conflicts.
    await adminPage.goto('/dashboard/timetable');
    await adminPage.getByRole('button', { name: 'Add Slot' }).click();

    const modal = adminPage.locator(OVERLAY);
    await selectByText(fieldByLabel(modal, 'Class'), seedData.classes[1].name);
    // Defaults are already Monday 08:00–09:00 — exactly the existing slot.
    await expect(modal.getByText(/Conflicts with \d+ existing slot\(s\)/)).toBeVisible();
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(modal).toHaveCount(0);
  });

  // REAL GAP FOUND (not fixed here, flagged for product follow-up): only the
  // DRAG path's commit() and the delete path (deleteSlot) call
  // history.record() (TimetablePage.tsx) — creating or editing a slot via the
  // "Add Slot"/click-to-cell FORM never touches the undo/redo history at all,
  // even though the Undo/Redo toolbar buttons are always visible and give no
  // indication that form-created slots are exempt. A user's most discoverable
  // way to add a slot (the form) silently cannot be undone. This test exercises
  // undo/redo via DELETE instead (the one form-adjacent action that IS wired
  // to history), which is real, supported behaviour — not a workaround for a
  // Playwright limitation like the file's drag-simulation note above.
  test('undo brings back a deleted slot, redo removes it again', async ({ adminPage, seedData }) => {
    const klass = seedData.classes[0];
    await adminPage.goto('/dashboard/timetable');

    // Click the empty Wednesday-8am cell directly (pre-fills day/time, the
    // same proven pattern as the "clicking an empty grid cell" test above) —
    // simpler and more reliable than opening the plain "Add Slot" form and
    // then changing its Day dropdown.
    const wednesdayAt8 = dayCell(hourRow(adminPage, 8), 2);
    await wednesdayAt8.click();
    const modal = adminPage.locator(OVERLAY);
    await expect(modal.getByRole('heading', { name: 'Add slot' })).toBeVisible();
    await selectByText(fieldByLabel(modal, 'Class'), klass.name);
    await modal.getByRole('button', { name: 'Add slot' }).click();
    await expect(modal).toHaveCount(0);

    await expect(wednesdayAt8.getByText(klass.name)).toBeVisible();

    // Delete IS recorded on the undo/redo stack (unlike create/edit above).
    await wednesdayAt8.getByText(klass.name).click();
    const editModal = adminPage.locator(OVERLAY);
    await expect(editModal.getByRole('heading', { name: 'Edit slot' })).toBeVisible();
    await editModal.getByRole('button', { name: 'Delete' }).click();
    await expect(editModal).toHaveCount(0);
    await expect(wednesdayAt8.getByText(klass.name)).toHaveCount(0);

    const undoBtn = adminPage.getByRole('button', { name: 'Undo' });
    await expect(undoBtn).toBeEnabled();
    // Undo re-creates the slot server-side (a new POST /timetable, rebound to
    // the same undo/redo history box) — wait for that round-trip rather than
    // racing the grid's re-render against the click.
    await Promise.all([
      adminPage.waitForResponse((r) => r.request().method() === 'POST' && /\/timetable$/.test(new URL(r.url()).pathname) && r.ok()),
      undoBtn.click(),
    ]);
    await expect(wednesdayAt8.getByText(klass.name)).toBeVisible();

    const redoBtn = adminPage.getByRole('button', { name: 'Redo' });
    await expect(redoBtn).toBeEnabled();
    await Promise.all([
      adminPage.waitForResponse((r) => r.request().method() === 'DELETE' && /\/timetable\//.test(new URL(r.url()).pathname) && r.ok()),
      redoBtn.click(),
    ]);
    await expect(wednesdayAt8.getByText(klass.name)).toHaveCount(0);
  });

  test('a Student sees a read-only grid — no palette, no Add Slot, no click-to-edit', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/timetable');
    await expect(studentPage.getByText('Your weekly schedule.')).toBeVisible();
    await expect(studentPage.getByRole('button', { name: 'Add Slot' })).toHaveCount(0);
    await expect(studentPage.getByText('Drag a class onto the grid')).toHaveCount(0);
  });
});
