import {
  CreateHealthHospitalSchema,
  HEALTH_APPROVAL_DOCUMENT_MAX_BYTES,
  HealthApprovalDocumentSchema,
  HealthDepartment,
  HealthDepartmentInputSchema,
  HealthHospital,
  HealthHospitalType,
  healthApprovalDocumentMimeType,
  PluginExecutionContext,
  PluginModule,
  PluginRegistration,
  PluginTransaction,
  StudentHealthClearance,
  UpdateHealthDepartmentSchema,
  UpdateHealthHospitalSchema,
  UpdateStudentHealthClearanceSchema,
  decryptField,
  encryptField,
} from '@eduscola/contracts';
import { checkDepartmentAvailability, clearancesByDepartment } from './stages-sante/availability';
import { registerCapacity } from './stages-sante/capacity-summary';
import { seedTunisianHospitals } from './seed-hospitals';
import { MIGRATION_0006_PLACEMENTS } from './migration-0006';
import { registerDossierSanitaire } from './dossier-sanitaire';
import { registerPlacements } from './stages-sante/placements';
import { registerEvaluations } from './evaluations-cliniques';
import { registerSuiviPedagogique } from './suivi-pedagogique';
import {
  MIGRATION_0007_DEPARTMENT_SUPERVISORS,
  deleteSupervisorsOf,
  registerEncadrants,
  supervisorsByDepartment,
} from './encadrants';
import { lockRegionalQuota } from './shared';

interface HospitalRow {
  id: string;
  image_url: string | null;
  name_fr: string;
  name_ar: string | null;
  type: HealthHospitalType;
  region: string;
  address: string | null;
  convention_doc_url: string | null;
  convention_doc_filename: string | null;
  has_convention_document: boolean;
  encadrant_name: string | null;
  encadrant_email: string | null;
  encadrant_phone: string | null;
}

interface DepartmentRow {
  id: string;
  hospital_id: string;
  name: string;
  name_ar: string | null;
  chef_de_service_name: string | null;
  max_quota: number;
  current_enrolled: number;
  is_chef_approved: boolean;
  places_locked: boolean;
  authorization_doc_filename: string | null;
}

function hospitalResponse(row: HospitalRow): HealthHospital {
  return {
    id: row.id,
    imageUrl: row.image_url,
    nameFr: row.name_fr,
    nameAr: row.name_ar,
    type: row.type,
    region: row.region,
    address: row.address,
    conventionDocUrl: decryptField(row.convention_doc_url) ?? null,
    conventionDocFilename: row.convention_doc_filename,
    encadrantName: decryptField(row.encadrant_name) ?? null,
    encadrantEmail: decryptField(row.encadrant_email) ?? null,
    encadrantPhone: decryptField(row.encadrant_phone) ?? null,
    isInstitutionallyApproved: row.has_convention_document,
    departments: [],
  };
}

function departmentResponse(row: DepartmentRow): HealthDepartment {
  return {
    id: row.id,
    hospitalId: row.hospital_id,
    name: row.name,
    nameAr: row.name_ar,
    chefDeServiceName: row.chef_de_service_name,
    maxQuota: Number(row.max_quota),
    currentEnrolled: Number(row.current_enrolled),
    isChefApproved: row.is_chef_approved,
    placesLocked: row.places_locked,
    authorizationDocFilename: row.authorization_doc_filename,
  };
}

const HealthUniversityInternshipsModule: PluginModule = {
  manifest: {
    id: 'health-internships',
    name: 'Health University Internships',
    version: '0.1.0',
    dependencies: ['students'],
    data: { namespace: 'health_internships' },
    publishes: [
      { type: 'health-internships.placement.changed', version: 1 },
      { type: 'health-internships.clearance.reviewed', version: 1 },
    ],
    subscribes: [],
    entitlement: 'internships',
    marketplace: {
      displayName: 'Health University Internships',
      description: 'Manage hospital placements and their institutional, departmental and student clearances.',
      category: 'healthcare',
      icon: 'hospital',
      official: true,
      configurationSchema: {
        type: 'object',
        properties: {
          regionalQuotas: {
            type: 'object',
            additionalProperties: { type: 'integer', minimum: 0 },
          },
        },
        additionalProperties: false,
      },
      capabilities: ['hospitals.list', 'hospitals.manage', 'eligibility.check', 'health-file.review', 'placements.manage', 'evaluations.manage', 'follow-up.manage'],
      permissions: ['health-internships.view', 'health-internships.manage'],
    },
    rpc: [
      { operation: 'listHospitals', version: 1 },
      { operation: 'createHospital', version: 1 },
      { operation: 'updateHospital', version: 1 },
      { operation: 'deleteHospital', version: 1 },
      { operation: 'createDepartment', version: 1 },
      { operation: 'updateDepartment', version: 1 },
      { operation: 'deleteDepartment', version: 1 },
      { operation: 'uploadHospitalConvention', version: 1 },
      { operation: 'getHospitalConventionDocument', version: 1 },
      { operation: 'uploadDepartmentAuthorization', version: 1 },
      { operation: 'getDepartmentAuthorizationDocument', version: 1 },
      { operation: 'updateStudentClearance', version: 1 },
      { operation: 'seedTunisiaPreset', version: 1 },
      { operation: 'listRegionalQuotas', version: 1 },
      { operation: 'setRegionalQuota', version: 1 },
      { operation: 'capacity.summary', version: 1 },
      { operation: 'clearance.get', version: 1 },
      { operation: 'clearance.list', version: 1 },
      { operation: 'clearance.save', version: 1 },
      { operation: 'clearance.uploadDocument', version: 1 },
      { operation: 'clearance.getDocument', version: 1 },
      { operation: 'clearance.submit', version: 1 },
      { operation: 'clearance.review', version: 1 },
      { operation: 'placements.apply', version: 1 },
      { operation: 'placements.assign', version: 1 },
      { operation: 'placements.preview', version: 1 },
      { operation: 'placements.assignMany', version: 1 },
      { operation: 'placements.mine', version: 1 },
      { operation: 'placements.cancelMine', version: 1 },
      { operation: 'placements.list', version: 1 },
      { operation: 'placements.decide', version: 1 },
      { operation: 'placements.update', version: 1 },
      { operation: 'criteria.list', version: 1 },
      { operation: 'criteria.create', version: 1 },
      { operation: 'criteria.update', version: 1 },
      { operation: 'criteria.delete', version: 1 },
      { operation: 'evaluations.get', version: 1 },
      { operation: 'evaluations.save', version: 1 },
      { operation: 'evaluations.createLink', version: 1 },
      { operation: 'evaluations.linkPreview', version: 1 },
      { operation: 'evaluations.linkSubmit', version: 1 },
      { operation: 'followUps.list', version: 1 },
      { operation: 'followUps.create', version: 1 },
      { operation: 'followUps.delete', version: 1 },
      { operation: 'supervisors.create', version: 1 },
      { operation: 'supervisors.update', version: 1 },
      { operation: 'supervisors.delete', version: 1 },
    ],
    migrations: [
      {
        id: '0001_hospitals',
        up: `
        CREATE TABLE IF NOT EXISTS health_internships__hospital (
          id BIGSERIAL PRIMARY KEY,
          name_fr TEXT NOT NULL UNIQUE,
          name_ar TEXT,
          type TEXT NOT NULL,
          region TEXT NOT NULL,
          address TEXT,
          convention_doc_url TEXT,
          is_institutionally_approved BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS health_internships__hospital_department (
          id BIGSERIAL PRIMARY KEY,
          hospital_id BIGINT NOT NULL,
          name TEXT NOT NULL,
          chef_de_service_name TEXT,
          max_quota INTEGER NOT NULL DEFAULT 0,
          current_enrolled INTEGER NOT NULL DEFAULT 0,
          is_chef_approved BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          CONSTRAINT health_internships__department_hospital_fkey
            FOREIGN KEY (hospital_id) REFERENCES health_internships__hospital(id)
            ON DELETE CASCADE ON UPDATE NO ACTION,
          CONSTRAINT health_internships__department_name_key UNIQUE (hospital_id, name)
        );
        CREATE TABLE IF NOT EXISTS health_internships__student_clearance (
          student_id TEXT PRIMARY KEY,
          has_rc_insurance BOOLEAN NOT NULL DEFAULT FALSE,
          rc_policy_number TEXT,
          rc_doc_url TEXT,
          rc_expires_at TIMESTAMPTZ,
          has_vaccination_clearance BOOLEAN NOT NULL DEFAULT FALSE,
          medical_fitness_doc_url TEXT,
          is_verified BOOLEAN NOT NULL DEFAULT FALSE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS health_internships__department_hospital_idx
          ON health_internships__hospital_department(hospital_id);
        `,
      },
      {
        id: '0004_drs_region_quotas',
        up: `
          CREATE TABLE IF NOT EXISTS health_internships__drs_region_quotas (
            region TEXT PRIMARY KEY,
            max_quota INTEGER NOT NULL CHECK (max_quota >= 0),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
        `,
      },
      {
        id: '0002_hospital_media_and_bilingual_departments',
        up: `
          ALTER TABLE health_internships__hospital
            ADD COLUMN IF NOT EXISTS seed_key TEXT,
            ADD COLUMN IF NOT EXISTS image_url TEXT;
          ALTER TABLE health_internships__hospital_department
            ADD COLUMN IF NOT EXISTS name_ar TEXT;
          DO $$
          BEGIN
            IF NOT EXISTS (
              SELECT 1 FROM pg_constraint
               WHERE conname = 'health_internships__hospital_seed_key_key'
                 AND conrelid = 'health_internships__hospital'::regclass
            ) THEN
              ALTER TABLE health_internships__hospital
                ADD CONSTRAINT health_internships__hospital_seed_key_key UNIQUE (seed_key);
            END IF;
          END $$;
        `,
      },
      {
        id: '0003_approval_documents',
        up: `
          ALTER TABLE health_internships__hospital
            ADD COLUMN IF NOT EXISTS convention_doc_filename TEXT,
            ADD COLUMN IF NOT EXISTS convention_doc_mime_type TEXT,
            ADD COLUMN IF NOT EXISTS convention_doc_size_bytes INTEGER,
            ADD COLUMN IF NOT EXISTS convention_doc_data BYTEA;
          ALTER TABLE health_internships__hospital_department
            ADD COLUMN IF NOT EXISTS authorization_doc_filename TEXT,
            ADD COLUMN IF NOT EXISTS authorization_doc_mime_type TEXT,
            ADD COLUMN IF NOT EXISTS authorization_doc_size_bytes INTEGER,
            ADD COLUMN IF NOT EXISTS authorization_doc_data BYTEA;
          UPDATE health_internships__hospital SET is_institutionally_approved = FALSE
            WHERE convention_doc_data IS NULL;
          UPDATE health_internships__hospital_department SET is_chef_approved = FALSE
            WHERE authorization_doc_data IS NULL;
        `,
      },
      {
        id: '0005_hospital_encadrant',
        up: `
          ALTER TABLE health_internships__hospital
            ADD COLUMN IF NOT EXISTS encadrant_name TEXT,
            ADD COLUMN IF NOT EXISTS encadrant_email TEXT,
            ADD COLUMN IF NOT EXISTS encadrant_phone TEXT;
        `,
      },
      { id: '0006_placements_carnet_suivi', up: MIGRATION_0006_PLACEMENTS },
      { id: '0007_department_supervisors', up: MIGRATION_0007_DEPARTMENT_SUPERVISORS },
      {
        id: '0008_department_places_locked',
        up: `
          ALTER TABLE health_internships__hospital_department
            ADD COLUMN IF NOT EXISTS places_locked BOOLEAN NOT NULL DEFAULT FALSE;
        `,
      },
      {
        id: '0009_assign_batch',
        up: `
          CREATE TABLE IF NOT EXISTS health_internships__assign_batch (
            id TEXT PRIMARY KEY,
            fingerprint TEXT NOT NULL,
            placement_ids TEXT NOT NULL DEFAULT '[]',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
        `,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    registerDossierSanitaire(reg);
    registerPlacements(reg);
    registerEvaluations(reg);
    registerSuiviPedagogique(reg);
    registerEncadrants(reg);
    registerCapacity(reg);

    reg.onRequest('listRegionalQuotas', 1, async (_payload, ctx) => {
      const legacyConfiguration = regionalQuotaConfiguration(ctx);
      if (Object.keys(legacyConfiguration).length) {
        await ctx.tx(async (tx) => {
          for (const [region, maxQuota] of Object.entries(legacyConfiguration)) {
            await tx.query(
              `INSERT INTO health_internships__drs_region_quotas (region, max_quota)
               VALUES ($1, $2) ON CONFLICT (region) DO NOTHING`,
              [region, maxQuota],
            );
          }
        });
      }
      const rows = await ctx.db.query<{ region: string; allocatedQuota: number; maxQuota: number | null }>(
        `SELECT h.region,
                COALESCE(SUM(d.max_quota), 0)::INTEGER AS "allocatedQuota",
                q.max_quota AS "maxQuota"
           FROM health_internships__hospital h
           LEFT JOIN health_internships__hospital_department d ON d.hospital_id = h.id
           LEFT JOIN health_internships__drs_region_quotas q ON q.region = h.region
          GROUP BY h.region, q.max_quota`,
      );
      const quotas = new Map(rows.map((row) => [row.region, row]));
      // Caps can be configured before any hospital exists in the region (step 1 of the page).
      const capRows = await ctx.db.query<{ region: string; maxQuota: number }>(
        `SELECT region, max_quota AS "maxQuota"
           FROM health_internships__drs_region_quotas`,
      );
      for (const row of capRows) {
        if (!quotas.has(row.region)) {
          quotas.set(row.region, { region: row.region, maxQuota: row.maxQuota, allocatedQuota: 0 });
        }
      }
      for (const [region, maxQuota] of Object.entries(legacyConfiguration)) {
        if (!quotas.has(region)) {
          quotas.set(region, { region, maxQuota, allocatedQuota: 0 });
        }
      }
      return {
        regionalQuotas: [...quotas.values()].sort((left, right) => left.region.localeCompare(right.region)),
      };
    });

    reg.onRequest('setRegionalQuota', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const region = typeof input.region === 'string' ? input.region.trim() : '';
      const maxQuota = input.maxQuota;
      if (!region || !Number.isSafeInteger(maxQuota) || Number(maxQuota) < 0) {
        throw new Error('valid region and non-negative integer regional quota are required');
      }
      await ctx.tx(async (tx) => {
        await lockRegionalQuota(tx, ctx.tenantId, region);
        const allocatedQuota = await regionalQuotaTotal(tx, region);
        if (Number(maxQuota) < allocatedQuota) {
          throw new Error(`DRS regional quota for ${region} cannot be lower than its ${allocatedQuota} assigned places`);
        }
        await tx.query(
          `INSERT INTO health_internships__drs_region_quotas (region, max_quota, updated_at)
           VALUES ($1, $2, now())
           ON CONFLICT (region) DO UPDATE SET max_quota = EXCLUDED.max_quota, updated_at = now()`,
          [region, maxQuota],
        );
      });
      return { region, maxQuota };
    });

    reg.onRequest('listHospitals', 1, async (payload, ctx) => {
        const request = (payload ?? {}) as { isStudent?: unknown };
        const isStudent = request.isStudent === true;
      const hospitalRows = await ctx.db.query<HospitalRow>(
        `SELECT id, image_url, name_fr, name_ar, type, region, address, convention_doc_url,
                convention_doc_filename, (convention_doc_data IS NOT NULL) AS has_convention_document,
                encadrant_name, encadrant_email, encadrant_phone
           FROM health_internships__hospital
          ORDER BY region, name_fr`,
      );
      const departmentRows = await ctx.db.query<DepartmentRow>(
        `SELECT id, hospital_id, name, name_ar, chef_de_service_name, max_quota,
                authorization_doc_filename,
                current_enrolled, is_chef_approved, places_locked
           FROM health_internships__hospital_department
          ORDER BY name`,
      );
      const hospitals = hospitalRows.map(hospitalResponse);
      // Supervisors are people outside the school: a student's listing never reads them.
      const supervisors = isStudent ? null : await supervisorsByDepartment(ctx.db);
      // Staff read the same gates as a student: one source for "why is this place not bookable".
      const clearances = await clearancesByDepartment(ctx);
      const departmentsByHospital = new Map<string, HealthDepartment[]>();
      for (const row of departmentRows) {
        const department = departmentResponse(row);
        if (supervisors) department.supervisors = supervisors.get(department.id) ?? [];
        const list = departmentsByHospital.get(department.hospitalId) ?? [];
        const missing = clearances.get(department.id) ?? ['Convention Hospitalière manquante'];
        department.isAvailableForApply = missing.length === 0;
        department.missingClearances = missing;
        if (isStudent) department.authorizationDocFilename = null;
        list.push(department);
        departmentsByHospital.set(department.hospitalId, list);
      }
      for (const hospital of hospitals) {
        hospital.departments = departmentsByHospital.get(hospital.id) ?? [];
        if (isStudent) {
          hospital.conventionDocUrl = null;
          hospital.conventionDocFilename = null;
          hospital.encadrantName = null;
          hospital.encadrantEmail = null;
          hospital.encadrantPhone = null;
        }
      }
      return { hospitals };
    });

    reg.onRequest('createHospital', 1, async (payload, ctx) => {
      const parsed = CreateHealthHospitalSchema.safeParse(payload);
      if (!parsed.success) throw new Error('invalid hospital details');
      const input = parsed.data;
      const hospitalId = await ctx.tx(async (tx) => {
        await lockRegionalQuota(tx, ctx.tenantId, input.region);
        const total = await regionalQuotaTotal(tx, input.region);
        const newQuota = input.departments.reduce((sum, department) => sum + department.maxQuota, 0);
        const regionalCap = await regionalQuotaCap(ctx, tx, input.region);
        assertRegionalQuotaAssignment(input.region, total, total + newQuota, 0, newQuota, regionalCap);
        const rows = await tx.query<{ id: string }>(
          `INSERT INTO health_internships__hospital
            (name_fr, name_ar, type, region, address, image_url, convention_doc_url,
             encadrant_name, encadrant_email, encadrant_phone)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [
            input.nameFr, input.nameAr ?? null, input.type, input.region, input.address ?? null,
            input.imageUrl ?? null, encryptField(input.conventionDocUrl) ?? null,
            encryptField(input.encadrantName) ?? null, encryptField(input.encadrantEmail) ?? null,
            encryptField(input.encadrantPhone) ?? null,
          ],
        );
        const id = rows[0].id;
        for (const department of input.departments) {
          await tx.query(
            `INSERT INTO health_internships__hospital_department
              (hospital_id, name, name_ar, chef_de_service_name, max_quota)
             VALUES ($1, $2, $3, $4, $5)`,
            [id, department.name, department.nameAr ?? null, department.chefDeServiceName ?? null, department.maxQuota],
          );
        }
        return id;
      });
      return { hospital: await readHospital(ctx, hospitalId) };
    });

    reg.onRequest('updateHospital', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const id = String(input.id ?? '').trim();
      const parsed = UpdateHealthHospitalSchema.safeParse(input);
      if (!id || !parsed.success) throw new Error('valid hospital id and fields are required');
      const fields: Array<[keyof typeof parsed.data, string]> = [
        ['nameFr', 'name_fr'], ['nameAr', 'name_ar'], ['type', 'type'], ['region', 'region'],
        ['address', 'address'], ['imageUrl', 'image_url'], ['conventionDocUrl', 'convention_doc_url'],
        ['encadrantName', 'encadrant_name'], ['encadrantEmail', 'encadrant_email'],
        ['encadrantPhone', 'encadrant_phone'],
      ];
      const assignments: string[] = [];
      const params: unknown[] = [id];
      for (const [field, column] of fields) {
        if (parsed.data[field] !== undefined) {
          let value: unknown;
          switch (field) {
            case 'conventionDocUrl': value = encryptField(parsed.data.conventionDocUrl); break;
            case 'encadrantName': value = encryptField(parsed.data.encadrantName); break;
            case 'encadrantEmail': value = encryptField(parsed.data.encadrantEmail); break;
            case 'encadrantPhone': value = encryptField(parsed.data.encadrantPhone); break;
            default: value = parsed.data[field];
          }
          params.push(value);
          assignments.push(`${column} = $${params.length}`);
        }
      }
      assignments.push('updated_at = now()');
      const targetRegion = parsed.data.region;
      const update = (query: { query<T>(sql: string, params?: unknown[]): Promise<T[]> }) =>
        query.query<{ id: string }>(
          `UPDATE health_internships__hospital SET ${assignments.join(', ')} WHERE id = $1 RETURNING id`,
          params,
        );
      const rows = targetRegion === undefined
        ? await update(ctx.db)
        : await ctx.tx(async (tx) => {
            const currentRows = await tx.query<{ region: string; max_quota: number | null }>(
              `SELECT h.region, d.max_quota
                 FROM health_internships__hospital h
                 LEFT JOIN health_internships__hospital_department d ON d.hospital_id = h.id
                WHERE h.id = $1
                FOR UPDATE OF h`,
              [id],
            );
            const current = currentRows[0];
            if (!current) throw new Error('hospital not found');
            if (current.region !== targetRegion) {
              const regions = [current.region, targetRegion].sort();
              for (const region of regions) await lockRegionalQuota(tx, ctx.tenantId, region);
              const destinationTotal = await regionalQuotaTotal(tx, targetRegion);
              const regionalCap = await regionalQuotaCap(ctx, tx, targetRegion);
              const movedQuota = currentRows.reduce((total, row) => total + Number(row.max_quota ?? 0), 0);
              assertRegionalQuotaAssignment(
                targetRegion,
                destinationTotal,
                destinationTotal + movedQuota,
                0,
                movedQuota,
                regionalCap,
              );
            }
            return update(tx);
          });
      if (!rows.length) throw new Error('hospital not found');
      return { hospital: await readHospital(ctx, id) };
    });

    reg.onRequest('deleteHospital', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.id ?? '').trim();
      if (!hospitalId) throw new Error('hospital id is required');

      await ctx.tx(async (tx) => {
        const hospitals = await tx.query<{ id: string }>(
          'SELECT id FROM health_internships__hospital WHERE id = $1 FOR UPDATE',
          [hospitalId],
        );
        if (!hospitals.length) throw new Error('hospital not found');
        const departments = await tx.query<{ current_enrolled: number }>(
          `SELECT current_enrolled
             FROM health_internships__hospital_department
            WHERE hospital_id = $1
            FOR UPDATE`,
          [hospitalId],
        );
        const open = await tx.query(
          `SELECT 1 FROM health_internships__placement WHERE hospital_id = $1 AND status IN ('pending', 'accepted') LIMIT 1`,
          [hospitalId],
        );
        if (open.length || departments.some((department) => Number(department.current_enrolled) > 0)) {
          throw new Error('hospital has active placements and cannot be deleted');
        }
        await deleteSupervisorsOf(tx, hospitalId);
        await tx.query(
          'DELETE FROM health_internships__hospital WHERE id = $1',
          [hospitalId],
        );
      });
      return { deleted: true };
    });

    reg.onRequest('uploadHospitalConvention', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.hospitalId ?? '').trim();
      const parsed = HealthApprovalDocumentSchema.safeParse(input);
      if (!hospitalId) throw new Error('hospital id is required');
      if (!parsed.success) throw new Error(`convention document is invalid: ${parsed.error.issues[0]?.message ?? 'check the file'}`);
      const buffer = approvalDocumentBuffer(parsed.data.dataBase64);
      const mimeType = healthApprovalDocumentMimeType(parsed.data.filename);
      if (!mimeType) throw new Error('document type is not supported');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE health_internships__hospital
            SET convention_doc_filename = $2, convention_doc_mime_type = $3,
                convention_doc_size_bytes = $4, convention_doc_data = $5,
                is_institutionally_approved = TRUE, updated_at = now()
          WHERE id = $1 RETURNING id`,
        [hospitalId, parsed.data.filename, mimeType, buffer.length, buffer],
      );
      if (!rows.length) throw new Error('hospital not found');
      return { hospital: await readHospital(ctx, hospitalId) };
    });

    reg.onRequest('getHospitalConventionDocument', 1, async (payload, ctx) => {
      const hospitalId = String((payload as { hospitalId?: unknown })?.hospitalId ?? '').trim();
      if (!hospitalId) throw new Error('hospital id is required');
      const rows = await ctx.db.query<{
        convention_doc_filename: string;
        convention_doc_mime_type: string;
        convention_doc_data: Buffer;
      }>(
        `SELECT convention_doc_filename, convention_doc_mime_type, convention_doc_data
           FROM health_internships__hospital WHERE id = $1`,
        [hospitalId],
      );
      const row = rows[0];
      if (!row?.convention_doc_data) throw new Error('convention document not found');
      return {
        filename: row.convention_doc_filename,
        mimeType: row.convention_doc_mime_type,
        dataBase64: row.convention_doc_data.toString('base64'),
      };
    });

    reg.onRequest('createDepartment', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.hospitalId ?? '').trim();
      const parsed = HealthDepartmentInputSchema.safeParse({
        name: input.name,
        nameAr: input.nameAr,
        chefDeServiceName: input.chefDeServiceName,
        maxQuota: input.maxQuota,
      });
      if (!hospitalId || !parsed.success) throw new Error('valid hospital id and department details are required');
      const department = parsed.data;
      const rows = await ctx.tx(async (tx) => {
        const hospitals = await tx.query<{ id: string; region: string }>(
          'SELECT id, region FROM health_internships__hospital WHERE id = $1 FOR UPDATE',
          [hospitalId],
        );
        if (!hospitals.length) throw new Error('hospital not found');
        await lockRegionalQuota(tx, ctx.tenantId, hospitals[0].region);
        const total = await regionalQuotaTotal(tx, hospitals[0].region);
        const regionalCap = await regionalQuotaCap(ctx, tx, hospitals[0].region);
        assertRegionalQuotaAssignment(
          hospitals[0].region, total, total + department.maxQuota, 0, department.maxQuota, regionalCap,
        );
        return tx.query<{ id: string }>(
          `INSERT INTO health_internships__hospital_department
            (hospital_id, name, name_ar, chef_de_service_name, max_quota)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [hospitalId, department.name, department.nameAr ?? null, department.chefDeServiceName ?? null, department.maxQuota],
        );
      });
      return { department: await readDepartment(ctx, rows[0].id) };
    });

    reg.onRequest('updateDepartment', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.hospitalId ?? '').trim();
      const departmentId = String(input.departmentId ?? '').trim();
      const parsed = UpdateHealthDepartmentSchema.safeParse(input);
      if (!hospitalId || !departmentId || !parsed.success) throw new Error('valid hospital, department and fields are required');
      if (parsed.data.isChefApproved === true) {
        const evidence = await ctx.db.query<{ authorization_doc_data: Buffer | null }>(
          `SELECT authorization_doc_data
             FROM health_internships__hospital_department
            WHERE hospital_id = $1 AND id = $2`,
          [hospitalId, departmentId],
        );
        if (!evidence[0]?.authorization_doc_data) {
          throw new Error('department approval requires an uploaded authorization document');
        }
      }
      const fields: Array<[keyof typeof parsed.data, string]> = [
        ['name', 'name'], ['nameAr', 'name_ar'], ['chefDeServiceName', 'chef_de_service_name'],
        ['maxQuota', 'max_quota'], ['isChefApproved', 'is_chef_approved'],
        ['placesLocked', 'places_locked'],
      ];
      const assignments: string[] = [];
      const params: unknown[] = [hospitalId, departmentId];
      for (const [field, column] of fields) {
        if (parsed.data[field] !== undefined) {
          params.push(parsed.data[field]);
          assignments.push(`${column} = $${params.length}`);
        }
      }
      if (parsed.data.chefDeServiceName !== undefined && parsed.data.isChefApproved === undefined) {
        assignments.push('is_chef_approved = FALSE');
      }
      assignments.push('updated_at = now()');
      const update = (query: { query<T>(sql: string, params?: unknown[]): Promise<T[]> }) =>
        query.query<{ id: string }>(
          `UPDATE health_internships__hospital_department
              SET ${assignments.join(', ')}
            WHERE hospital_id = $1 AND id = $2
            RETURNING id`,
          params,
        );
      const rows = parsed.data.maxQuota === undefined
        ? await update(ctx.db)
        : await ctx.tx(async (tx) => {
            const currentRows = await tx.query<{
              region: string;
              max_quota: number;
              current_enrolled: number;
              places_locked: boolean;
            }>(
              `SELECT h.region, d.max_quota, d.current_enrolled, d.places_locked
                 FROM health_internships__hospital h
                 JOIN health_internships__hospital_department d ON d.hospital_id = h.id
                WHERE h.id = $1 AND d.id = $2
                FOR UPDATE OF h, d`,
              [hospitalId, departmentId],
            );
            const current = currentRows[0];
            if (!current) throw new Error('department not found');
            // Unlocking is a step of its own: one request never unlocks and changes the number.
            if (current.places_locked && parsed.data.maxQuota !== Number(current.max_quota)) {
              throw new Error('the department quota is locked: unlock it first');
            }
            if (parsed.data.maxQuota! < Number(current.current_enrolled)) {
              throw new Error(`department quota is invalid: ${Number(current.current_enrolled)} students already hold a place`);
            }
            await lockRegionalQuota(tx, ctx.tenantId, current.region);
            const total = await regionalQuotaTotal(tx, current.region);
            const regionalCap = await regionalQuotaCap(ctx, tx, current.region);
            assertRegionalQuotaAssignment(
              current.region,
              total,
              total - Number(current.max_quota) + parsed.data.maxQuota!,
              Number(current.max_quota),
              parsed.data.maxQuota!,
              regionalCap,
            );
            return update(tx);
          });
      if (!rows.length) throw new Error('department not found');
      return { department: await readDepartment(ctx, departmentId) };
    });

    reg.onRequest('deleteDepartment', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.hospitalId ?? '').trim();
      const departmentId = String(input.departmentId ?? '').trim();
      if (!hospitalId || !departmentId) throw new Error('hospital and department ids are required');

      await ctx.tx(async (tx) => {
        const rows = await tx.query<{ current_enrolled: number }>(
          `SELECT current_enrolled
             FROM health_internships__hospital_department
            WHERE hospital_id = $1 AND id = $2
            FOR UPDATE`,
          [hospitalId, departmentId],
        );
        if (!rows.length) throw new Error('department not found');
        const open = await tx.query(
          `SELECT 1 FROM health_internships__placement WHERE department_id = $1 AND status IN ('pending', 'accepted') LIMIT 1`,
          [departmentId],
        );
        if (open.length || Number(rows[0].current_enrolled) > 0) {
          throw new Error('department has active placements and cannot be deleted');
        }
        await deleteSupervisorsOf(tx, hospitalId, departmentId);
        await tx.query(
          `DELETE FROM health_internships__hospital_department
            WHERE hospital_id = $1 AND id = $2`,
          [hospitalId, departmentId],
        );
      });
      return { deleted: true };
    });

    reg.onRequest('uploadDepartmentAuthorization', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.hospitalId ?? '').trim();
      const departmentId = String(input.departmentId ?? '').trim();
      const parsed = HealthApprovalDocumentSchema.safeParse(input);
      if (!hospitalId || !departmentId) throw new Error('hospital and department ids are required');
      if (!parsed.success) throw new Error(`authorization document is invalid: ${parsed.error.issues[0]?.message ?? 'check the file'}`);
      const buffer = approvalDocumentBuffer(parsed.data.dataBase64);
      const mimeType = healthApprovalDocumentMimeType(parsed.data.filename);
      if (!mimeType) throw new Error('document type is not supported');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE health_internships__hospital_department
            SET authorization_doc_filename = $3, authorization_doc_mime_type = $4,
                authorization_doc_size_bytes = $5, authorization_doc_data = $6,
                is_chef_approved = FALSE, updated_at = now()
          WHERE hospital_id = $1 AND id = $2 RETURNING id`,
        [hospitalId, departmentId, parsed.data.filename, mimeType, buffer.length, buffer],
      );
      if (!rows.length) throw new Error('department not found');
      return { department: await readDepartment(ctx, departmentId) };
    });

    reg.onRequest('getDepartmentAuthorizationDocument', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as { hospitalId?: unknown; departmentId?: unknown };
      const hospitalId = String(input?.hospitalId ?? '').trim();
      const departmentId = String(input?.departmentId ?? '').trim();
      if (!hospitalId || !departmentId) throw new Error('hospital and department ids are required');
      const rows = await ctx.db.query<{
        authorization_doc_filename: string;
        authorization_doc_mime_type: string;
        authorization_doc_data: Buffer;
      }>(
        `SELECT authorization_doc_filename, authorization_doc_mime_type, authorization_doc_data
           FROM health_internships__hospital_department
          WHERE hospital_id = $1 AND id = $2`,
        [hospitalId, departmentId],
      );
      const row = rows[0];
      if (!row?.authorization_doc_data) throw new Error('department authorization document not found');
      return {
        filename: row.authorization_doc_filename,
        mimeType: row.authorization_doc_mime_type,
        dataBase64: row.authorization_doc_data.toString('base64'),
      };
    });

    reg.onRequest('updateStudentClearance', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const studentId = String(input.studentId ?? '').trim();
      const parsed = UpdateStudentHealthClearanceSchema.safeParse(input);
      if (!studentId || !parsed.success) throw new Error('valid student id and clearance fields are required');
      const studentResult = await ctx.request('students', 'getById', 1, { id: studentId });
      const studentPayload = studentResult.ok ? studentResult.payload as { student?: unknown } | undefined : undefined;
      if (!studentPayload?.student) throw new Error('student not found');
      const fields: Array<[keyof typeof parsed.data, string]> = [
        ['hasRcInsurance', 'has_rc_insurance'], ['rcPolicyNumber', 'rc_policy_number'],
        ['rcDocUrl', 'rc_doc_url'], ['rcExpiresAt', 'rc_expires_at'],
        ['hasVaccinationClearance', 'has_vaccination_clearance'],
        ['medicalFitnessDocUrl', 'medical_fitness_doc_url'], ['isVerified', 'is_verified'],
      ];
      const params: unknown[] = [studentId];
      const columns: string[] = [];
      const values: string[] = [];
      const clearanceEvidenceChanged = [
        parsed.data.hasRcInsurance, parsed.data.rcPolicyNumber, parsed.data.rcDocUrl,
        parsed.data.rcExpiresAt, parsed.data.hasVaccinationClearance, parsed.data.medicalFitnessDocUrl,
      ].some((value) => value !== undefined);
      for (const [field, column] of fields) {
        if (parsed.data[field] !== undefined) {
          params.push(
            field === 'rcPolicyNumber' || field === 'rcDocUrl' || field === 'medicalFitnessDocUrl'
              ? encryptField(parsed.data[field] as string | null | undefined)
              : parsed.data[field],
          );
          columns.push(column);
          values.push(`$${params.length}`);
        }
      }
      const updateAssignments = columns.map((column) => `${column} = EXCLUDED.${column}`);
      if (clearanceEvidenceChanged && parsed.data.isVerified === undefined) {
        updateAssignments.push('is_verified = FALSE');
      }
      updateAssignments.push('updated_at = now()');
      const rows = await ctx.db.query<{
        student_id: string;
        has_rc_insurance: boolean;
        rc_policy_number: string | null;
        rc_doc_url: string | null;
        rc_expires_at: string | null;
        has_vaccination_clearance: boolean;
        medical_fitness_doc_url: string | null;
        is_verified: boolean;
      }>(
        `INSERT INTO health_internships__student_clearance (student_id, ${columns.join(', ')})
         VALUES ($1, ${values.join(', ')})
         ON CONFLICT (student_id) DO UPDATE SET ${updateAssignments.join(', ')}
         RETURNING student_id, has_rc_insurance, rc_policy_number, rc_doc_url, rc_expires_at,
                   has_vaccination_clearance, medical_fitness_doc_url, is_verified`,
        params,
      );
      // Keep the dossier status in step with the flag this older staff route writes directly.
      await ctx.db.query(
        `UPDATE health_internships__student_clearance
            SET status = CASE WHEN is_verified THEN 'verified' WHEN status = 'verified' THEN 'draft' ELSE status END,
                verified_at = CASE WHEN is_verified THEN COALESCE(verified_at, now()) END
          WHERE student_id = $1`,
        [studentId],
      );
      return { clearance: clearanceResponse(rows[0]) };
    });

    reg.onRequest('seedTunisiaPreset', 1, async (_payload, ctx) => {
      await seedTunisianHospitals(ctx);
      return { hospitals: await readHospitals(ctx) };
    });
  },
};

function clearanceResponse(row: {
  student_id: string;
  has_rc_insurance: boolean;
  rc_policy_number: string | null;
  rc_doc_url: string | null;
  rc_expires_at: string | null;
  has_vaccination_clearance: boolean;
  medical_fitness_doc_url: string | null;
  is_verified: boolean;
}): StudentHealthClearance {
  return {
    studentId: row.student_id,
    hasRcInsurance: row.has_rc_insurance,
    rcPolicyNumber: decryptField(row.rc_policy_number) ?? null,
    rcDocUrl: decryptField(row.rc_doc_url) ?? null,
    rcExpiresAt: row.rc_expires_at,
    hasVaccinationClearance: row.has_vaccination_clearance,
    medicalFitnessDocUrl: decryptField(row.medical_fitness_doc_url) ?? null,
    isVerified: row.is_verified,
  };
}

async function readHospital(ctx: PluginExecutionContext, id: string): Promise<HealthHospital | null> {
  const hospitals = await ctx.db.query<HospitalRow>(
    `SELECT id, image_url, name_fr, name_ar, type, region, address, convention_doc_url,
            convention_doc_filename, (convention_doc_data IS NOT NULL) AS has_convention_document,
            encadrant_name, encadrant_email, encadrant_phone
       FROM health_internships__hospital
      WHERE id = $1`,
    [id],
  );
  if (!hospitals[0]) return null;
  const hospital = hospitalResponse(hospitals[0]);
  const departments = await ctx.db.query<DepartmentRow>(
    `SELECT id, hospital_id, name, name_ar, chef_de_service_name, max_quota,
            authorization_doc_filename,
            current_enrolled, is_chef_approved, places_locked
       FROM health_internships__hospital_department
      WHERE hospital_id = $1
      ORDER BY name`,
    [id],
  );
  const supervisors = await supervisorsByDepartment(ctx.db, id);
  hospital.departments = departments.map((row) => {
    const department = departmentResponse(row);
    department.supervisors = supervisors.get(department.id) ?? [];
    return department;
  });
  return hospital;
}

async function readHospitals(ctx: PluginExecutionContext): Promise<HealthHospital[]> {
  const rows = await ctx.db.query<HospitalRow>(
    `SELECT id, image_url, name_fr, name_ar, type, region, address, convention_doc_url,
            convention_doc_filename, (convention_doc_data IS NOT NULL) AS has_convention_document,
            encadrant_name, encadrant_email, encadrant_phone
       FROM health_internships__hospital
      ORDER BY region, name_fr`,
  );
  const hospitals = await Promise.all(rows.map((row) => readHospital(ctx, row.id)));
  return hospitals.filter((hospital): hospital is HealthHospital => hospital !== null);
}

async function readDepartment(ctx: PluginExecutionContext, id: string): Promise<HealthDepartment | null> {
  const rows = await ctx.db.query<DepartmentRow>(
    `SELECT id, hospital_id, name, name_ar, chef_de_service_name, max_quota,
            authorization_doc_filename,
            current_enrolled, is_chef_approved, places_locked
       FROM health_internships__hospital_department
      WHERE id = $1`,
    [id],
  );
  if (!rows[0]) return null;
  const department = departmentResponse(rows[0]);
  department.supervisors = (await supervisorsByDepartment(ctx.db, department.hospitalId)).get(department.id) ?? [];
  return department;
}

export { checkDepartmentAvailability };
export { checkApplicationEligibility } from './stages-sante/availability';
export default HealthUniversityInternshipsModule;

function regionalQuotaConfiguration(ctx: PluginExecutionContext): Record<string, number> {
  const configured = ctx.configuration.regionalQuotas;
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) return {};
  return Object.fromEntries(
    Object.entries(configured).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isSafeInteger(entry[1]) && entry[1] >= 0,
    ),
  );
}

async function regionalQuotaTotal(query: PluginTransaction, region: string): Promise<number> {
  const rows = await query.query<{ total: number | string }>(
    `SELECT COALESCE(SUM(d.max_quota), 0)::BIGINT AS total
       FROM health_internships__hospital h
       JOIN health_internships__hospital_department d ON d.hospital_id = h.id
      WHERE h.region = $1`,
    [region],
  );
  return Number(rows[0]?.total ?? 0);
}

async function regionalQuotaCap(
  ctx: PluginExecutionContext,
  tx: PluginTransaction,
  region: string,
): Promise<number | undefined> {
  const rows = await tx.query<{ max_quota: number | null }>(
    'SELECT max_quota FROM health_internships__drs_region_quotas WHERE region = $1',
    [region],
  );
  return rows[0]?.max_quota ?? regionalQuotaConfiguration(ctx)[region];
}

function assertRegionalQuotaAssignment(
  region: string,
  currentTotal: number,
  nextTotal: number,
  currentDepartmentQuota: number,
  nextDepartmentQuota: number,
  regionalCap: number | undefined,
): void {
  if (regionalCap === undefined && nextDepartmentQuota > currentDepartmentQuota) {
    throw new Error(`DRS regional quota for ${region} must be configured before assigning more places`);
  }
  if (regionalCap !== undefined && nextTotal > regionalCap && nextDepartmentQuota > currentDepartmentQuota) {
    throw new Error(`department quotas exceed the DRS regional quota for ${region} (${currentTotal}/${regionalCap})`);
  }
}

function approvalDocumentBuffer(dataBase64: string): Buffer {
  const buffer = Buffer.from(dataBase64, 'base64');
  if (!buffer.length || buffer.toString('base64') !== dataBase64) {
    throw new Error('document data is invalid');
  }
  if (buffer.length > HEALTH_APPROVAL_DOCUMENT_MAX_BYTES) throw new Error('document file is invalid: larger than 10MB');
  return buffer;
}
