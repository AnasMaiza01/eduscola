import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STAGES_PERMISSION_KEYS, defaultStagesGrants, validateManifest, type StagesPermission,
} from '@eduscola/contracts';
import { decideCapacity, type CapacityInput } from './stages-capacity';

const held = (...p: StagesPermission[]) => new Set<StagesPermission>(p);
const base: CapacityInput = { kind: 'student', scoped: true, owns: true, jury: false, held: held('stages.dossier.own'), who: ['student'] };

test('owner with the permission may act; without the permission may not', () => {
  assert.equal(decideCapacity(base), 'ok');
  assert.equal(decideCapacity({ ...base, held: held() }), 'forbidden');
});

test('permission without the relation: someone else’s dossier is a 404', () => {
  assert.equal(decideCapacity({ ...base, owns: false }), 'not_found');
});

test('route-specific permission replaces the capacity default', () => {
  const journal = { ...base, perms: { student: 'stages.journal.write' as const } };
  assert.equal(decideCapacity(journal), 'forbidden');
  assert.equal(decideCapacity({ ...journal, held: held('stages.journal.write') }), 'ok');
});

test('staff = a management permission on a visible dossier, never a role name', () => {
  const staff: CapacityInput = { kind: null, scoped: false, owns: true, jury: false, held: held('stages.documents.validate'), who: ['staff'] };
  assert.equal(decideCapacity(staff), 'ok');
  assert.equal(decideCapacity({ ...staff, held: held('stages.dossier.own') }), 'forbidden');
  assert.equal(decideCapacity({ ...staff, perms: { staff: 'stages.pv.validate' } }), 'forbidden');
  // A scoped teacher granted a management permission acts only on dossiers they see.
  assert.equal(decideCapacity({ ...staff, kind: 'teacher', scoped: true, owns: false }), 'not_found');
  assert.equal(decideCapacity({ ...staff, kind: 'teacher', scoped: true, owns: true }), 'ok');
});

test('jury is contextual: the permission AND a seat on this dossier’s jury', () => {
  const juror: CapacityInput = { kind: 'teacher', scoped: true, owns: false, jury: true, held: held('stages.pv.note'), who: ['jury'] };
  assert.equal(decideCapacity(juror), 'ok');
  assert.equal(decideCapacity({ ...juror, jury: false }), 'not_found');
  assert.equal(decideCapacity({ ...juror, held: held() }), 'forbidden');
  // A juror is not the supervisor: a supervisor-only route stays closed.
  assert.equal(decideCapacity({ ...juror, who: ['supervisor'], held: held('stages.pv.note', 'stages.encadrement.manage') }), 'forbidden');
});

test('company supervisor needs stages.stagiaire.view and to be named on the dossier', () => {
  const company: CapacityInput = { kind: 'company', scoped: true, owns: true, jury: false, held: held('stages.stagiaire.view'), who: ['company'] };
  assert.equal(decideCapacity(company), 'ok');
  assert.equal(decideCapacity({ ...company, owns: false }), 'not_found');
});

test('installation defaults: unrestricted role holds all; unknown role holds nothing unless it writes internships', () => {
  assert.deepEqual(defaultStagesGrants({ name: 'X', unrestricted: true, writesInternships: false }).sort(), [...STAGES_PERMISSION_KEYS].sort());
  assert.deepEqual(defaultStagesGrants({ name: 'Custom', unrestricted: false, writesInternships: false }), []);
  const office = defaultStagesGrants({ name: 'Internships office', unrestricted: false, writesInternships: true });
  assert.ok(office.includes('stages.documents.validate') && !office.includes('stages.config.manage'));
  assert.ok(defaultStagesGrants({ name: 'Student', unrestricted: false, writesInternships: true }).includes('stages.dossier.own'));
  assert.ok(!defaultStagesGrants({ name: 'Teacher', unrestricted: false, writesInternships: true }).includes('stages.documents.validate'));
});

test('manifest: permissions follow the declared namespace and every UI "can" is declared', () => {
  const m = {
    id: 'internships', name: 'I', version: '1.0.0', data: { namespace: 'internships' }, entitlement: 'internships',
    marketplace: { permissionNamespace: 'stages', permissions: ['stages.dossier.own'] },
    ui: { navEntries: [{ label: 'x', to: '/x', can: 'stages.dossier.own' }] },
  };
  assert.equal(validateManifest(m).valid, true);
  const undeclared = { ...m, ui: { navEntries: [{ label: 'x', to: '/x', can: 'stages.pv.note' }] } };
  assert.equal(validateManifest(undeclared).valid, false);
  const wrongNs = { ...m, marketplace: { permissions: ['stages.dossier.own'] } };
  assert.equal(validateManifest(wrongNs).valid, false);
});
