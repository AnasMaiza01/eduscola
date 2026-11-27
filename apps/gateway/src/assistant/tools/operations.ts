import { z } from 'zod';
import { AssistantTool, L, id, limit, line, page, pick, readTool, show, writeTool } from './types';

const STAFF = ['Admin', 'Manager'] as const;
const REQUEST_STATUSES = ['requested', 'ready', 'delivered', 'rejected'] as const;
const REQUEST_FIELDS = ['id', 'studentId', 'studentName', 'typeId', 'typeName', 'status', 'notes', 'requiresSignature', 'signedAt', 'sentBySchool', 'createdAt', 'updatedAt'];
const INTERNSHIP_STATUSES = [
  'draft', 'submitted', 'under_review', 'approved', 'agreement_pending', 'ready', 'planned', 'in-progress',
  'suspended', 'completed', 'evaluated', 'closed', 'rejected', 'cancelled', 'returned', 'withdrawn',
] as const;
const INTERNSHIP_FIELDS = ['id', 'studentId', 'studentName', 'className', 'programName', 'company', 'typeLabel', 'subject', 'startDate', 'endDate', 'status', 'supervisorTeacherName', 'reportSubmitted', 'validated', 'nextStatuses'];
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
    description: 'Internship files the user can see, optionally by status: id, student, class, company, type, dates, status, academic supervisor and the statuses it may move to next.',
    feature: 'internships',
    input: { status: z.enum(INTERNSHIP_STATUSES).optional(), limit: limit(60) },
    run: async (api, a) => page((await api.get<{ internships: unknown[] }>('/internships', { status: a.status })).internships, INTERNSHIP_FIELDS, a.limit ?? 30),
  }),
  readTool({
    name: 'internship_overview',
    title: { en: 'Inspect an internship file', fr: 'Examiner un dossier de stage' },
    description:
      'One internship file in depth: its status, which requirements are met or missing, what each possible next status still lacks, the recommended next action, the documents on file and logbook progress. Use it to answer "is this file complete / what is missing".',
    feature: 'internships',
    input: { internshipId: id() },
    run: async (api, a) => {
      const [overview, docs] = await Promise.all([
        api.get<{ internship: Row; requirements?: { requirements?: Row[]; transitions?: Row[] }; nextAction?: Row; logbook?: Row }>(`/internships/${a.internshipId}/overview`),
        api.get<{ documents: unknown[] }>(`/internships/${a.internshipId}/documents`).catch(() => ({ documents: [] })),
      ]);
      return {
        internship: pick(overview.internship, INTERNSHIP_FIELDS),
        requirements: (overview.requirements?.requirements ?? []).map((r) => pick(r, ['key', 'met', 'requiredFor'])),
        missingByNextStatus: (overview.requirements?.transitions ?? []).map((t) => pick(t, ['status', 'missing'])),
        nextAction: pick(overview.nextAction, ['code']),
        logbook: pick(overview.logbook, ['approved', 'pending', 'needsRevision', 'hoursApproved', 'hoursLogged']),
        documents: page(docs.documents, ['id', 'kind', 'filename', 'reviewStatus', 'reviewReason', 'signedAt', 'locked', 'supersededAt'], 40).rows,
      };
    },
  }),
  writeTool({
    name: 'internship_transition',
    title: { en: 'Move an internship file forward', fr: 'Faire avancer un dossier de stage' },
    description:
      'Prepare moving one internship file to another status of its workflow (only a status listed in its nextStatuses), with an optional written reason. The school\'s requirements still apply and cannot be overridden here. Nothing changes until the user approves it.',
    feature: 'internships',
    risk: 'high',
    input: { internshipId: id(), status: z.enum(INTERNSHIP_STATUSES), reason: line(500).optional() },
    prepare: async (api, a) => {
      const { internship } = await api.get<{ internship: Row }>(`/internships/${a.internshipId}`);
      const next = Array.isArray(internship.nextStatuses) ? internship.nextStatuses.map(String) : [];
      if (!next.includes(a.status)) throw new Error(`This file is "${show(internship.status)}" and cannot move to "${a.status}". Possible: ${next.join(', ') || 'none'}.`);
      return {
        subject: `${show(internship.studentName) ?? '#' + show(internship.studentId)}${internship.company ? ` — ${show(internship.company)}` : ''}`,
        changes: [
          { label: L('Status', 'Statut'), before: show(internship.status), after: a.status },
          ...(a.reason ? [{ label: L('Reason', 'Motif'), before: null, after: a.reason }] : []),
        ],
        version: pick(internship, ['id', 'status', 'updatedAt']),
      };
    },
    // `override` and `shiftDates` are never sent: the workflow's own rules decide.
    execute: async (api, a) => pick((await api.post<{ internship: Row }>(`/internships/${a.internshipId}/transition`, { status: a.status, ...(a.reason ? { reason: a.reason } : {}) })).internship, INTERNSHIP_FIELDS),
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
