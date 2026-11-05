import {
  CreateHealthHospitalSchema,
  HealthApplicationEligibility,
  HealthApprovalDocumentSchema,
  HealthDepartment,
  HealthDepartmentInputSchema,
  HealthHospital,
  HealthHospitalType,
  healthApprovalDocumentMimeType,
  PluginExecutionContext,
  PluginModule,
  PluginRegistration,
  StudentHealthClearance,
  UpdateHealthDepartmentSchema,
  UpdateHealthHospitalSchema,
  UpdateStudentHealthClearanceSchema,
  decryptField,
  encryptField,
} from '@eduscola/contracts';
import { seedHospitals } from './seed-hospitals';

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
  convention_expires_at: string | null;
  is_institutionally_approved: boolean;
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
  authorization_doc_filename: string | null;
}

interface EligibilityRow {
  is_institutionally_approved: boolean;
  has_convention_document: boolean;
  convention_expires_at: string | null;
  department_hospital_id: string;
  is_chef_approved: boolean;
  has_authorization_document: boolean;
  current_enrolled: number;
  max_quota: number;
}

interface ClearanceRow {
  is_verified: boolean;
  has_rc_insurance: boolean;
  rc_doc_url: string | null;
  rc_expires_at: string | null;
  has_vaccination_clearance: boolean;
  medical_fitness_doc_url: string | null;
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
    conventionExpiresAt: row.convention_expires_at,
    isInstitutionallyApproved: row.is_institutionally_approved,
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
    authorizationDocFilename: row.authorization_doc_filename,
  };
}

function missingStudentClearances(clearance: ClearanceRow | undefined, now: Date): string[] {
  if (!clearance) {
    return ['Dossier sanitaire non vérifié', 'Assurance RC Stage non conforme', 'Carnet de vaccination / certificat médical manquant'];
  }
  const missing: string[] = [];
  if (!clearance.is_verified) missing.push('Dossier sanitaire non vérifié');
  if (
    !clearance.has_rc_insurance ||
    !clearance.rc_doc_url ||
    !clearance.rc_expires_at ||
    new Date(clearance.rc_expires_at).getTime() <= now.getTime()
  ) {
    missing.push('Assurance RC Stage non conforme');
  }
  if (!clearance.has_vaccination_clearance || !clearance.medical_fitness_doc_url) {
    missing.push('Carnet de vaccination / certificat médical manquant');
  }
  return missing;
}

/**
 * Checks all three independent gates using tenant-scoped database reads.
 * The server clock is the only source used to decide whether a document is valid.
 */
export async function checkApplicationEligibility(
  ctx: PluginExecutionContext,
  studentId: string,
  hospitalId: string,
  departmentId: string,
  now: Date = new Date(),
): Promise<HealthApplicationEligibility> {
  const hospitals = await ctx.db.query<EligibilityRow>(
    `SELECT h.is_institutionally_approved,
            (h.convention_doc_data IS NOT NULL) AS has_convention_document, h.convention_expires_at,
            d.hospital_id AS department_hospital_id, d.is_chef_approved,
            (d.authorization_doc_data IS NOT NULL) AS has_authorization_document,
            d.current_enrolled, d.max_quota
       FROM health_internships__hospital h
       JOIN health_internships__hospital_department d ON d.hospital_id = h.id
      WHERE h.id = $1 AND d.id = $2`,
    [hospitalId, departmentId],
  );
  const missing: string[] = [];
  const row = hospitals[0];
  if (
    !row ||
    row.department_hospital_id !== hospitalId ||
    !row.is_institutionally_approved ||
    !row.has_convention_document ||
    !row.convention_expires_at ||
    new Date(row.convention_expires_at).getTime() <= now.getTime()
  ) {
    missing.push('Convention Hospitalière manquante ou expirée');
  }
  if (!row || !row.is_chef_approved || !row.has_authorization_document) missing.push('Accord Chef de Service en attente');
  if (!row || Number(row.current_enrolled) >= Number(row.max_quota)) missing.push('Quota du service atteint');

  const clearances = studentId
    ? await ctx.db.query<ClearanceRow>(
        `SELECT is_verified, has_rc_insurance, rc_doc_url, rc_expires_at,
                has_vaccination_clearance, medical_fitness_doc_url
           FROM health_internships__student_clearance
          WHERE student_id = $1`,
        [studentId],
      )
    : [];
  missing.push(...missingStudentClearances(clearances[0], now));
  return { isEligible: missing.length === 0, missingClearances: missing };
}

const HealthInternshipsModule: PluginModule = {
  manifest: {
    id: 'health-internships',
    name: 'Health University Internships',
    version: '0.1.0',
    dependencies: ['students'],
    data: { namespace: 'health_internships' },
    publishes: [],
    subscribes: [],
    entitlement: 'internships',
    marketplace: {
      displayName: 'Health University Internships',
      description: 'Manage hospital placements and their institutional, departmental and student clearances.',
      category: 'healthcare',
      icon: 'hospital',
      official: true,
      capabilities: ['hospitals.list', 'hospitals.manage', 'eligibility.check'],
      permissions: ['health-internships.view', 'health-internships.manage'],
    },
    rpc: [
      { operation: 'listHospitals', version: 1 },
      { operation: 'createHospital', version: 1 },
      { operation: 'updateHospital', version: 1 },
      { operation: 'createDepartment', version: 1 },
      { operation: 'updateDepartment', version: 1 },
      { operation: 'uploadHospitalConvention', version: 1 },
      { operation: 'getHospitalConventionDocument', version: 1 },
      { operation: 'uploadDepartmentAuthorization', version: 1 },
      { operation: 'getDepartmentAuthorizationDocument', version: 1 },
      { operation: 'updateStudentClearance', version: 1 },
      { operation: 'seedTunisiaPreset', version: 1 },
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
          convention_expires_at TIMESTAMPTZ,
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
    ],
  },

  register(reg: PluginRegistration): void {
    reg.onRequest('listHospitals', 1, async (payload, ctx) => {
        const request = (payload ?? {}) as { studentId?: unknown; isStudent?: unknown };
        const studentId = typeof request.studentId === 'string' ? request.studentId : '';
        const isStudent = request.isStudent === true;
      const hospitalRows = await ctx.db.query<HospitalRow>(
        `SELECT id, image_url, name_fr, name_ar, type, region, address, convention_doc_url,
                convention_doc_filename,
                convention_expires_at, is_institutionally_approved
           FROM health_internships__hospital
          ORDER BY region, name_fr`,
      );
      const departmentRows = await ctx.db.query<DepartmentRow>(
        `SELECT id, hospital_id, name, name_ar, chef_de_service_name, max_quota,
                authorization_doc_filename,
                current_enrolled, is_chef_approved
           FROM health_internships__hospital_department
          ORDER BY name`,
      );
      const hospitals = hospitalRows.map(hospitalResponse);
      const departmentsByHospital = new Map<string, HealthDepartment[]>();
      for (const row of departmentRows) {
        const department = departmentResponse(row);
        const list = departmentsByHospital.get(department.hospitalId) ?? [];
        if (isStudent) {
          const eligibility = await checkApplicationEligibility(ctx, studentId, department.hospitalId, department.id);
          department.isAvailableForApply = eligibility.isEligible;
          department.missingClearances = eligibility.missingClearances;
          department.authorizationDocFilename = null;
        }
        list.push(department);
        departmentsByHospital.set(department.hospitalId, list);
      }
      for (const hospital of hospitals) {
        hospital.departments = departmentsByHospital.get(hospital.id) ?? [];
        if (isStudent) {
          hospital.conventionDocUrl = null;
          hospital.conventionDocFilename = null;
        }
      }
      return { hospitals };
    });

    reg.onRequest('createHospital', 1, async (payload, ctx) => {
      const parsed = CreateHealthHospitalSchema.safeParse(payload);
      if (!parsed.success) throw new Error('invalid hospital details');
      const input = parsed.data;
      const hospitalId = await ctx.tx(async (tx) => {
        const rows = await tx.query<{ id: string }>(
          `INSERT INTO health_internships__hospital
            (name_fr, name_ar, type, region, address, image_url, convention_doc_url, convention_expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [
            input.nameFr, input.nameAr ?? null, input.type, input.region, input.address ?? null,
            input.imageUrl ?? null, encryptField(input.conventionDocUrl) ?? null, input.conventionExpiresAt ?? null,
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
        ['conventionExpiresAt', 'convention_expires_at'], ['isInstitutionallyApproved', 'is_institutionally_approved'],
      ];
      const assignments: string[] = [];
      const params: unknown[] = [id];
      let conventionChanged = false;
      for (const [field, column] of fields) {
        if (parsed.data[field] !== undefined) {
          if (field === 'conventionDocUrl' || field === 'conventionExpiresAt') conventionChanged = true;
          params.push(field === 'conventionDocUrl' ? encryptField(parsed.data[field] as string | null | undefined) : parsed.data[field]);
          assignments.push(`${column} = $${params.length}`);
        }
      }
      if (conventionChanged && parsed.data.isInstitutionallyApproved === undefined) {
        assignments.push('is_institutionally_approved = FALSE');
      }
      if (parsed.data.isInstitutionallyApproved === true) {
        const current = await ctx.db.query<{ convention_doc_data: Buffer | null; convention_expires_at: string | null }>(
          `SELECT convention_doc_data, convention_expires_at
             FROM health_internships__hospital WHERE id = $1`,
          [id],
        );
        const expiry = parsed.data.conventionExpiresAt !== undefined
          ? parsed.data.conventionExpiresAt
          : current[0]?.convention_expires_at;
        if (!current[0]?.convention_doc_data || !expiry || new Date(expiry).getTime() <= Date.now()) {
          throw new Error('hospital approval requires an uploaded convention document and a valid expiry date');
        }
      }
      assignments.push('updated_at = now()');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE health_internships__hospital SET ${assignments.join(', ')} WHERE id = $1 RETURNING id`,
        params,
      );
      if (!rows.length) throw new Error('hospital not found');
      return { hospital: await readHospital(ctx, id) };
    });

    reg.onRequest('uploadHospitalConvention', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.hospitalId ?? '').trim();
      const parsed = HealthApprovalDocumentSchema.safeParse(input);
      if (!hospitalId || !parsed.success) throw new Error('valid hospital id and convention document are required');
      const buffer = approvalDocumentBuffer(parsed.data.dataBase64);
      const mimeType = healthApprovalDocumentMimeType(parsed.data.filename);
      if (!mimeType) throw new Error('document type is not supported');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE health_internships__hospital
            SET convention_doc_filename = $2, convention_doc_mime_type = $3,
                convention_doc_size_bytes = $4, convention_doc_data = $5,
                is_institutionally_approved = FALSE, updated_at = now()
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
      const hospitals = await ctx.db.query<{ id: string }>(
        'SELECT id FROM health_internships__hospital WHERE id = $1',
        [hospitalId],
      );
      if (!hospitals.length) throw new Error('hospital not found');
      const department = parsed.data;
      const rows = await ctx.db.query<{ id: string }>(
        `INSERT INTO health_internships__hospital_department
          (hospital_id, name, name_ar, chef_de_service_name, max_quota)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [hospitalId, department.name, department.nameAr ?? null, department.chefDeServiceName ?? null, department.maxQuota],
      );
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
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE health_internships__hospital_department
            SET ${assignments.join(', ')}
          WHERE hospital_id = $1 AND id = $2
          RETURNING id`,
        params,
      );
      if (!rows.length) throw new Error('department not found');
      return { department: await readDepartment(ctx, departmentId) };
    });

    reg.onRequest('uploadDepartmentAuthorization', 1, async (payload, ctx) => {
      const input = (payload ?? {}) as Record<string, unknown>;
      const hospitalId = String(input.hospitalId ?? '').trim();
      const departmentId = String(input.departmentId ?? '').trim();
      const parsed = HealthApprovalDocumentSchema.safeParse(input);
      if (!hospitalId || !departmentId || !parsed.success) {
        throw new Error('valid hospital, department and authorization document are required');
      }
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
      return { clearance: clearanceResponse(rows[0]) };
    });

    reg.onRequest('seedTunisiaPreset', 1, async (_payload, ctx) => {
      await seedHospitals(ctx);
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
            convention_doc_filename,
            convention_expires_at, is_institutionally_approved
       FROM health_internships__hospital
      WHERE id = $1`,
    [id],
  );
  if (!hospitals[0]) return null;
  const hospital = hospitalResponse(hospitals[0]);
  const departments = await ctx.db.query<DepartmentRow>(
    `SELECT id, hospital_id, name, name_ar, chef_de_service_name, max_quota,
            authorization_doc_filename,
            current_enrolled, is_chef_approved
       FROM health_internships__hospital_department
      WHERE hospital_id = $1
      ORDER BY name`,
    [id],
  );
  hospital.departments = departments.map(departmentResponse);
  return hospital;
}

async function readHospitals(ctx: PluginExecutionContext): Promise<HealthHospital[]> {
  const rows = await ctx.db.query<HospitalRow>(
    `SELECT id, image_url, name_fr, name_ar, type, region, address, convention_doc_url,
            convention_doc_filename,
            convention_expires_at, is_institutionally_approved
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
            current_enrolled, is_chef_approved
       FROM health_internships__hospital_department
      WHERE id = $1`,
    [id],
  );
  return rows[0] ? departmentResponse(rows[0]) : null;
}

export default HealthInternshipsModule;

function approvalDocumentBuffer(dataBase64: string): Buffer {
  const buffer = Buffer.from(dataBase64, 'base64');
  if (!buffer.length || buffer.toString('base64') !== dataBase64) {
    throw new Error('document data is invalid');
  }
  if (buffer.length > 3 * 1024 * 1024) throw new Error('document file is invalid: larger than 3MB');
  return buffer;
}
