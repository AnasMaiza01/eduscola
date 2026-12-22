import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  CreateHealthHospitalSchema,
  PluginExecutionContext,
  TenantQuery,
  UpdateHealthHospitalSchema,
} from '@eduscola/contracts';
import { checkDepartmentAvailability } from './availability';

function context(hasConventionDocument: boolean): Pick<PluginExecutionContext, 'db' | 'configuration'> {
  const query: TenantQuery['query'] = async <T>(sql: string): Promise<T[]> => {
    if (sql.includes('FROM health_internships__hospital h')) {
      return [{
        region: 'Tunis',
        has_convention_document: hasConventionDocument,
        department_hospital_id: 'hospital-1',
        is_chef_approved: true,
        has_authorization_document: true,
        current_enrolled: 1,
        max_quota: 4,
        regional_quota_total: 4,
        regional_quota_cap: 10,
        is_institutionally_approved: false,
      }] as T[];
    }
    if (sql.includes('FROM health_internships__student_clearance')) {
      return [{
        is_verified: true,
        has_rc_insurance: true,
        rc_doc_url: 'https://example.test/insurance.pdf',
        rc_expires_at: '2099-01-01T00:00:00.000Z',
        has_vaccination_clearance: true,
        medical_fitness_doc_url: 'https://example.test/medical.pdf',
      }] as T[];
    }
    throw new Error(`Unexpected availability query: ${sql}`);
  };
  const db: TenantQuery = {
    query,
    forYear: () => db,
    allYears: () => db,
  };
  return {
    configuration: {},
    db,
  };
}

test('an uploaded hospital convention is sufficient without an expiry date or manual approval', async () => {
  const result = await checkDepartmentAvailability(
    context(true),
    'student-1',
    'hospital-1',
    'department-1',
    new Date('2026-01-01T00:00:00.000Z'),
  );
  assert.equal(result.isEligible, true);
  assert.deepEqual(result.missingClearances, []);
});

test('a hospital without an uploaded convention remains unavailable', async () => {
  const result = await checkDepartmentAvailability(
    context(false),
    'student-1',
    'hospital-1',
    'department-1',
    new Date('2026-01-01T00:00:00.000Z'),
  );
  assert.equal(result.isEligible, false);
  assert.ok(result.missingClearances.includes('Convention Hospitalière manquante'));
});

test('hospital create and update contracts accept encadrant contact details without expiry', () => {
  const details = {
    encadrantName: 'Dr. Test',
    encadrantEmail: 'encadrant@example.test',
    encadrantPhone: '+216 00 000 000',
  };
  const creation = CreateHealthHospitalSchema.safeParse({
    nameFr: 'Hôpital de test',
    type: 'CHU',
    region: 'Tunis',
    ...details,
  });
  const update = UpdateHealthHospitalSchema.safeParse(details);
  assert.equal(creation.success, true);
  assert.equal(update.success, true);
});
