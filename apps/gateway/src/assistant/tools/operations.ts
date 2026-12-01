import { z } from 'zod';
import { AssistantTool, L, id, limit, page, pick, readTool, show, writeTool } from './types';

const STAFF = ['Admin', 'Manager'] as const;
const REQUEST_STATUSES = ['requested', 'ready', 'delivered', 'rejected'] as const;
const REQUEST_FIELDS = ['id', 'studentId', 'studentName', 'typeId', 'typeName', 'status', 'notes', 'requiresSignature', 'signedAt', 'sentBySchool', 'createdAt', 'updatedAt'];
// Mirrors STAGE_STATUSES (contracts/internship.ts). No contact field (supervisor e-mail/phone) reaches the model.
const INTERNSHIP_STATUSES = ['draft', 'submitted', 'returned', 'validated', 'completed', 'rejected', 'cancelled'] as const;
const INTERNSHIP_FIELDS = ['id', 'studentId', 'studentName', 'typeLabel', 'company', 'subject', 'startDate', 'endDate', 'status', 'academicTeacherName', 'requiresAcademic', 'hasDefence', 'finalGrade'];
const STAT_SECTIONS = ['overview', 'enrollment', 'teachers', 'grades', 'attendance'] as const;

type Row = Record<string, unknown>;

export const OPERATION_TOOLS: AssistantTool[] = [
  // ── Documents ────────────────────────────────────────────────────────────
  readTool({
    name: 'document_types_list',
    title: { en: 'List document types', fr: 'Lister les types de documents' },
    description: 'Administrative document types the school issues (certificates, attestations…): id, name, category, whether a signature is required.',
    feature: 'documents',
    input: {},
    run: async (api) => page((await api.get<{ types: unknown[] }>('/documents/types')).types, ['id', 'name', 'description', 'category', 'requiresSignature', 'isActive'], 60),
  }),
  readTool({
    name: 'document_requests_list',
    title: { en: 'List document requests', fr: 'Lister les demandes de documents' },
    description: 'Document requests, optionally for one student or one status (requested, ready, delivered, rejected): id, student, document type, status, dates.',
    feature: 'documents',
    input: { status: z.enum(REQUEST_STATUSES).optional(), studentId: id().optional(), limit: limit(60) },
    run: async (api, a) => page((await api.get<{ requests: unknown[] }>('/documents/requests', { status: a.status, studentId: a.studentId })).requests, REQUEST_FIELDS, a.limit ?? 30),
  }),
  writeTool({
    name: 'document_request_set_status',
    title: { en: 'Update a document request', fr: 'Mettre à jour une demande de document' },
    description:
      'Prepare a status change of one document request: requested → ready or rejected; ready → delivered or rejected. Nothing changes until the user approves it.',
    feature: 'documents',
    roles: STAFF,
    risk: 'medium',
    // Refusing someone's request is not a routine step.
    riskOf: (a) => (a.status === 'rejected' ? 'high' : 'medium'),
    input: { requestId: id(), status: z.enum(['ready', 'delivered', 'rejected']) },
    prepare: async (api, a) => {
      const { request } = await api.get<{ request: Row }>(`/documents/requests/${a.requestId}`);
      if (request.status === a.status) throw new Error(`The request is already ${a.status}.`);
      return {
        subject: `${show(request.typeName) ?? 'Document'} — ${show(request.studentName) ?? '#' + show(request.studentId)}`,
        changes: [{ label: L('Status', 'Statut'), before: show(request.status), after: a.status }],
        version: pick(request, ['id', 'status', 'updatedAt', 'archivedAt']),
      };
    },
    execute: async (api, a) => pick((await api.patch<{ request: Row }>(`/documents/requests/${a.requestId}/status`, { status: a.status })).request, REQUEST_FIELDS),
  }),

  // ── Internships ──────────────────────────────────────────────────────────
  readTool({
    name: 'internships_list',
    title: { en: 'List internships', fr: 'Lister les stages' },
    description: 'Internships the user can see, optionally by status (draft, submitted, returned, validated, completed, rejected, cancelled): id, student, type, company, subject, dates, status, academic supervisor, final grade.',
    feature: 'internships',
    input: { status: z.enum(INTERNSHIP_STATUSES).optional(), limit: limit(60) },
    run: async (api, a) => page((await api.get<{ stages: unknown[] }>('/internships', { status: a.status })).stages, INTERNSHIP_FIELDS, a.limit ?? 30),
  }),
  readTool({
    name: 'internship_overview',
    title: { en: 'Inspect an internship', fr: 'Examiner un stage' },
    description:
      'One internship in depth: its facts, whether the agreement, the company supervisor and the academic supervisor are in place, the office\'s last note, and its status history. Use it to answer "is this internship complete / what is missing".',
    feature: 'internships',
    input: { internshipId: id() },
    run: async (api, a) => {
      const [{ stage }, { log }] = await Promise.all([
        api.get<{ stage: Row }>(`/internships/${a.internshipId}`),
        api.get<{ log: unknown[] }>(`/internships/${a.internshipId}/log`).catch(() => ({ log: [] })),
      ]);
      return {
        internship: pick(stage, [...INTERNSHIP_FIELDS, 'staffNote', 'defenceDate', 'companyConfirmedAt', 'companyEvaluatedAt']),
        hasAgreement: !!stage.agreement,
        hasCompanySupervisor: !!stage.companySupervisor,
        hasAcademicSupervisor: !!stage.academicTeacherId,
        history: page(log, ['action', 'fromStatus', 'toStatus', 'reason', 'createdAt'], 40).rows,
      };
    },
  }),

  // ── Administration ───────────────────────────────────────────────────────
  readTool({
    name: 'statistics',
    title: { en: 'Read school statistics', fr: 'Consulter les statistiques' },
    description:
      'Aggregated figures of the school for the current academic year, by section: overview (enrolled, teachers), enrollment (by program, class, gender, nationality), teachers (assignments), grades (coverage, distributions) or attendance (rate, by class and month). A metric whose status is not "ok" has no reliable value: say so instead of quoting it.',
    feature: 'statistics',
    roles: STAFF,
    input: { section: z.enum(STAT_SECTIONS) },
    run: async (api, a) => api.get(`/statistics/${a.section}`),
  }),
];
