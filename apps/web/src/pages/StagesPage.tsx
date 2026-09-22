import { useEffect, useState, FormEvent } from 'react';
import { useAcademicYear } from '../academic-year';
import {
  Award,
  FileText,
  Users,
  Briefcase,
  BarChart3,
  Loader2,
  Plus,
  Pencil,
  Trash2,
  X,
  Download,
  Upload,
  PenLine,
  CheckCircle2,
  ShieldCheck,
  Building2,
} from 'lucide-react';
import {
  apiListInternships,
  apiUpdateInternship,
  apiValidateSupervisors,
  apiListTeachers,
  apiListInternshipDocuments,
  apiOpenInternshipDocument,
  apiUploadInternshipDocument,
  apiSignInternshipDocument,
  apiDownloadInternshipDocument,
  apiDeleteInternshipDocument,
  apiInternshipDashboard,
  apiListCompanies,
  apiCreateCompany,
  apiUpdateCompany,
  apiDeleteCompany,
  apiListOffers,
  apiCreateOffer,
  apiUpdateOffer,
  apiDeleteOffer,
  apiListApplications,
  apiUpdateApplicationStatus,
  INTERNSHIP_DOCUMENT_KINDS,
  INTERNSHIP_DOCUMENT_LABELS,
  OFFER_STATUSES,
  Internship,
  InternshipDocument,
  InternshipDocumentKind,
  Teacher,
  Company,
  CompanyInput,
  Offer,
  OfferInput,
  OfferStatus,
  Application,
  ApplicationStatus,
  InternshipDashboard,
} from '../api';
import { InternshipsList } from './InternshipsPage';
import { useToast } from '../toast';
import { Overlay } from '../components/ui/Modal';
import { PageTabs } from '../components/ui/Tabs';

/**
 * StagesPage — the single staff entry point for the internship lifecycle,
 * DISPLAYED as "Internships" (not the French "Stages" — see the `raw`
 * sidebar entry and `data-no-translate` h1) even though the component/file
 * keep the "Stages" name internally (formerly two sidebar items: this page's
 * documents/encadrement/offers/dashboard tabs, plus a separate "Internships"
 * link for the list itself). The "Overview" tab renders `InternshipsList` —
 * the exact same stats/filters/table/modals as the standalone
 * /dashboard/internships route that Teacher/Student/Parent still use for
 * their own scoped internships — so staff get everything from one place with
 * no duplicated code. The other four tabs are what this page originally
 * added: a documents overview across every internship (reusing the same
 * generate/upload/sign endpoints InternshipsList's modal already calls),
 * structured academic+professional supervisor assignment with an explicit
 * validation step, a full companies/offers/applications pipeline, and a
 * dashboard tying it all together.
 */

type Tab = 'internships' | 'documents' | 'encadrement' | 'offers' | 'dashboard';
// Tab label is "Overview" (not "Internships") — the page itself is already
// titled "Internships" (see the h1 below), so the first tab would otherwise
// duplicate the page name.
const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'internships', label: 'Overview', icon: <Award size={16} /> },
  { key: 'documents', label: 'Documents', icon: <FileText size={16} /> },
  { key: 'encadrement', label: 'Encadrement', icon: <Users size={16} /> },
  { key: 'offers', label: 'Offres & Candidatures', icon: <Briefcase size={16} /> },
  { key: 'dashboard', label: 'Tableau de bord', icon: <BarChart3 size={16} /> },
];

export function StagesPage() {
  const [tab, setTab] = useState<Tab>('internships');
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        {/* data-no-translate: named "Internships" deliberately in every
            language, not machine-translated to "Stages" when lang=fr (see
            the matching `raw: true` sidebar entry in AppShell.tsx). */}
        <h1 className="text-2xl font-bold tracking-tight" data-no-translate>Internships</h1>
        <p className="mt-1 text-surface-500">Documents, encadrement, offres & candidatures: the internship lifecycle in one place.</p>
      </div>
      <PageTabs label="Internships" value={tab} onChange={setTab} tabs={TABS}>
        {tab === 'internships' && <InternshipsList />}
        {tab === 'documents' && <DocumentsTab />}
        {tab === 'encadrement' && <SupervisionTab />}
        {tab === 'offers' && <OffersTab />}
        {tab === 'dashboard' && <DashboardTab />}
      </PageTabs>
    </div>
  );
}

/* ============================ 1. Documents ============================ */

function DocumentsTab() {
  const toast = useToast();
  const [internships, setInternships] = useState<Internship[]>([]);
  const [counts, setCounts] = useState<Map<string, { uploaded: number; signed: number }>>(new Map());
  const [loading, setLoading] = useState(true);
  const [managing, setManaging] = useState<Internship | null>(null);

  async function reload() {
    setLoading(true);
    try {
      const list = await apiListInternships();
      setInternships(list);
      const docLists = await Promise.all(list.map((i) => apiListInternshipDocuments(i.id).catch(() => [] as InternshipDocument[])));
      const m = new Map<string, { uploaded: number; signed: number }>();
      list.forEach((i, idx) => {
        const docs = docLists[idx];
        m.set(i.id, { uploaded: docs.length, signed: docs.filter((d) => d.signedAt).length });
      });
      setCounts(m);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="card p-0 overflow-hidden">
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
      ) : internships.length === 0 ? (
        <div className="py-12 text-center text-sm text-surface-400">No internships yet. Create one from the Internships page.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-2">Student</th>
                <th className="px-4 py-2">Company</th>
                <th className="px-4 py-2">Uploaded</th>
                <th className="px-4 py-2">Signed</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {internships.map((i) => {
                const c = counts.get(i.id) ?? { uploaded: 0, signed: 0 };
                return (
                  <tr key={i.id}>
                    <td className="px-4 py-2 font-medium">{i.studentName ?? i.studentId}</td>
                    <td className="px-4 py-2 text-surface-500">{i.company}</td>
                    <td className="px-4 py-2">{c.uploaded}/{INTERNSHIP_DOCUMENT_KINDS.length}</td>
                    <td className="px-4 py-2">
                      {c.signed > 0 ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={13} /> {c.signed}</span>
                      ) : (
                        <span className="text-surface-400">0</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setManaging(i)}>
                        Manage
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {managing && (
        <InternshipDocumentsModal
          internship={managing}
          onClose={() => setManaging(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}

function InternshipDocumentsModal({ internship, onClose, onChanged }: { internship: Internship; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [generating, setGenerating] = useState<InternshipDocumentKind | null>(null);
  const [docs, setDocs] = useState<InternshipDocument[] | null>(null);
  const [uploadKind, setUploadKind] = useState<InternshipDocumentKind>('convention');
  const [uploading, setUploading] = useState(false);
  const [signingId, setSigningId] = useState<string | null>(null);

  const reloadDocs = () => apiListInternshipDocuments(internship.id).then(setDocs).catch(() => undefined);
  useEffect(() => { reloadDocs(); }, [internship.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function open(kind: InternshipDocumentKind) {
    setGenerating(kind);
    try {
      await apiOpenInternshipDocument(internship.id, kind);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setGenerating(null);
    }
  }

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const base64 = await readAsBase64(file);
      await apiUploadInternshipDocument(internship.id, uploadKind, file.name, base64);
      await reloadDocs();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  }

  async function onSign(doc: InternshipDocument) {
    setSigningId(doc.id);
    try {
      await apiSignInternshipDocument(internship.id, doc.id);
      await reloadDocs();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSigningId(null);
    }
  }

  async function onDelete(doc: InternshipDocument) {
    if (!window.confirm(`Delete "${doc.filename}"?`)) return;
    try {
      await apiDeleteInternshipDocument(internship.id, doc.id);
      await reloadDocs();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Internship paperwork</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label="Close"><X size={18} /></button>
        </div>
        <p className="text-sm text-surface-500">{internship.studentName ?? internship.studentId} · {internship.company} · {internship.subject}</p>
        <div className="flex flex-col gap-1.5 overflow-y-auto">
          <div className="text-xs font-semibold uppercase tracking-wide text-surface-400">Generate a form</div>
          {INTERNSHIP_DOCUMENT_KINDS.map((kind) => (
            <button
              key={kind}
              onClick={() => open(kind)}
              disabled={generating === kind}
              className="flex items-center justify-between rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800"
            >
              <span className="flex items-center gap-2"><FileText size={15} className="text-surface-400" /> {INTERNSHIP_DOCUMENT_LABELS[kind]}</span>
              {generating === kind && <Loader2 size={14} className="animate-spin text-surface-400" />}
            </button>
          ))}
          <div className="mt-2 flex items-center gap-2">
            <select value={uploadKind} onChange={(e) => setUploadKind(e.target.value as InternshipDocumentKind)} className="flex-1 rounded-lg border border-surface-200 bg-white px-2 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800">
              {INTERNSHIP_DOCUMENT_KINDS.map((kind) => <option key={kind} value={kind}>{INTERNSHIP_DOCUMENT_LABELS[kind]}</option>)}
            </select>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
              {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              Upload signed copy
              <input type="file" className="hidden" onChange={(e) => { onPickFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          </div>
          <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-surface-400">Uploaded files</div>
          {docs === null && <div className="flex items-center gap-2 py-2 text-sm text-surface-400"><Loader2 size={14} className="animate-spin" /> Loading…</div>}
          {docs !== null && docs.length === 0 && <div className="py-2 text-sm text-surface-400">No files uploaded yet.</div>}
          {docs?.map((doc) => (
            <div key={doc.id} className="flex items-center justify-between gap-2 rounded-lg border border-surface-200 px-3 py-2 dark:border-surface-700">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium" title={doc.filename}>{INTERNSHIP_DOCUMENT_LABELS[doc.kind]}: {doc.filename}</span>
                <span className="text-xs text-surface-500">
                  {doc.signedAt ? <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CheckCircle2 size={12} /> Signed by {doc.signedBy}</span> : 'Awaiting signature'}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button onClick={() => apiDownloadInternshipDocument(doc)} title="Download" className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Download size={15} /></button>
                {!doc.signedAt && (
                  <button onClick={() => onSign(doc)} disabled={signingId === doc.id} title="E-sign" className="rounded-lg p-1.5 text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-500/10">
                    {signingId === doc.id ? <Loader2 size={15} className="animate-spin" /> : <PenLine size={15} />}
                  </button>
                )}
                <button onClick={() => onDelete(doc)} title="Delete" className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"><Trash2 size={15} /></button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Overlay>
  );
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/* ============================ 2. Encadrement ============================ */

function SupervisionTab() {
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [internships, setInternships] = useState<Internship[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Internship | null>(null);

  async function reload() {
    setLoading(true);
    try {
      const [i, t] = await Promise.all([apiListInternships(), apiListTeachers({ academicYearId })]);
      setInternships(i);
      setTeachers(t);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function validate(i: Internship) {
    try {
      await apiValidateSupervisors(i.id);
      toast('Supervisors validated', 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <div className="card p-0 overflow-hidden">
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
      ) : internships.length === 0 ? (
        <div className="py-12 text-center text-sm text-surface-400">No internships yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-2">Student</th>
                <th className="px-4 py-2">Academic supervisor</th>
                <th className="px-4 py-2">Professional supervisor</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {internships.map((i) => (
                <tr key={i.id}>
                  <td className="px-4 py-2 font-medium">{i.studentName ?? i.studentId}<span className="block text-xs font-normal text-surface-400">{i.company}</span></td>
                  <td className="px-4 py-2">{i.supervisorTeacherName ?? <span className="text-surface-400">Not assigned</span>}</td>
                  <td className="px-4 py-2">
                    {i.professionalSupervisorName ? (
                      <>
                        {i.professionalSupervisorName}
                        {i.professionalSupervisorEmail && <span className="block text-xs text-surface-400">{i.professionalSupervisorEmail}</span>}
                      </>
                    ) : <span className="text-surface-400">Not assigned</span>}
                  </td>
                  <td className="px-4 py-2">
                    {i.supervisorsValidated ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                        <ShieldCheck size={12} /> Validated
                      </span>
                    ) : (
                      <span className="text-xs text-surface-400">Pending</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <div className="flex justify-end gap-1">
                      <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setEditing(i)}>
                        Assign
                      </button>
                      {!i.supervisorsValidated && i.supervisorTeacherId && i.professionalSupervisorName && (
                        <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10" onClick={() => validate(i)}>
                          Validate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <SupervisorModal
          internship={editing}
          teachers={teachers}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}
    </div>
  );
}

function SupervisorModal({ internship, teachers, onClose, onSaved }: { internship: Internship; teachers: Teacher[]; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [supervisorTeacherId, setSupervisorTeacherId] = useState(internship.supervisorTeacherId ?? '');
  const [name, setName] = useState(internship.professionalSupervisorName ?? '');
  const [email, setEmail] = useState(internship.professionalSupervisorEmail ?? '');
  const [phone, setPhone] = useState(internship.professionalSupervisorPhone ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiUpdateInternship(internship.id, {
        supervisorTeacherId: supervisorTeacherId || null,
        professionalSupervisorName: name.trim() || null,
        professionalSupervisorEmail: email.trim() || null,
        professionalSupervisorPhone: phone.trim() || null,
      });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Assign supervisors</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <p className="text-xs text-surface-500">{internship.studentName ?? internship.studentId} · {internship.company}</p>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Academic supervisor (teacher)</label>
          <select className="field" value={supervisorTeacherId} onChange={(e) => setSupervisorTeacherId(e.target.value)}>
            <option value="">None</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div className="space-y-3 rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <p className="text-xs font-semibold uppercase tracking-wide text-surface-400">Professional supervisor (maître de stage)</p>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sami Ben Ali" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Email</label>
              <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Phone</label>
              <input className="field" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} Save
          </button>
        </div>
      </form>
    </Overlay>
  );
}

/* =================== 3. Offres & Candidatures =================== */

function OffersTab() {
  const [section, setSection] = useState<'companies' | 'offers' | 'applications'>('offers');
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(['offers', 'companies', 'applications'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSection(s)}
            className={'rounded-full px-4 py-1.5 text-sm font-semibold transition ' + (section === s ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}
          >
            {s === 'offers' ? 'Offers' : s === 'companies' ? 'Companies' : 'Applications'}
          </button>
        ))}
      </div>
      {section === 'companies' && <CompaniesSection />}
      {section === 'offers' && <OffersSection />}
      {section === 'applications' && <ApplicationsSection />}
    </div>
  );
}

function CompaniesSection() {
  const toast = useToast();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ company: Company | null } | null>(null);

  async function reload() {
    setLoading(true);
    try { setCompanies(await apiListCompanies()); } catch (e) { toast((e as Error).message, 'error'); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(c: Company) {
    if (!window.confirm(`Delete "${c.name}"? Existing offers/internships keep their historical link.`)) return;
    try { await apiDeleteCompany(c.id); await reload(); } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <div className="card p-0 overflow-hidden">
      <div className="flex items-center justify-between border-b border-surface-200 p-4 dark:border-surface-800">
        <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Companies</h3>
        <button className="btn-primary" onClick={() => setEditing({ company: null })}><Plus size={16} className="mr-1.5" /> New company</button>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
      ) : companies.length === 0 ? (
        <div className="py-12 text-center text-sm text-surface-400">No companies yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-2">Name</th>
                <th className="px-4 py-2">Contact</th>
                <th className="px-4 py-2">Sector</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {companies.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2 font-medium">{c.name}{c.address && <span className="block text-xs font-normal text-surface-400">{c.address}</span>}</td>
                  <td className="px-4 py-2 text-surface-500">{c.contactPerson ?? '—'}{c.email && <span className="block text-xs">{c.email}</span>}</td>
                  <td className="px-4 py-2 text-surface-500">{c.sector ?? '—'}</td>
                  <td className="px-4 py-2">
                    <div className="flex justify-end gap-1">
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing({ company: c })}><Pencil size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => remove(c)}><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <CompanyModal company={editing.company} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
      )}
    </div>
  );
}

function CompanyModal({ company, onClose, onSaved }: { company: Company | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState<CompanyInput>({
    name: company?.name ?? '', address: company?.address ?? '', phone: company?.phone ?? '',
    email: company?.email ?? '', website: company?.website ?? '', contactPerson: company?.contactPerson ?? '', sector: company?.sector ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof CompanyInput>(k: K, v: CompanyInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.name.trim()) throw new Error('Name is required');
      if (company) await apiUpdateCompany(company.id, form);
      else await apiCreateCompany(form);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{company ? 'Edit company' : 'New company'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Address</label>
            <input className="field" value={form.address ?? ''} onChange={(e) => set('address', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Phone</label>
            <input className="field" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Email</label>
            <input className="field" type="email" value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Website</label>
            <input className="field" value={form.website ?? ''} onChange={(e) => set('website', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Sector</label>
            <input className="field" value={form.sector ?? ''} onChange={(e) => set('sector', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Contact person</label>
            <input className="field" value={form.contactPerson ?? ''} onChange={(e) => set('contactPerson', e.target.value)} />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} Save</button>
        </div>
      </form>
    </Overlay>
  );
}

const OFFER_STATUS_LABEL: Record<OfferStatus, string> = { draft: 'Draft', published: 'Published', closed: 'Closed' };
const OFFER_STATUS_CLS: Record<OfferStatus, string> = {
  draft: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  published: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  closed: 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400',
};

function OffersSection() {
  const toast = useToast();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ offer: Offer | null } | null>(null);
  const [creatingCompanyFirst, setCreatingCompanyFirst] = useState(false);

  async function reload() {
    setLoading(true);
    try {
      const [o, c] = await Promise.all([apiListOffers(), apiListCompanies()]);
      setOffers(o);
      setCompanies(c);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(o: Offer) {
    if (!window.confirm(`Delete "${o.title}"?`)) return;
    try { await apiDeleteOffer(o.id); await reload(); } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <div className="card p-0 overflow-hidden">
      <div className="flex items-center justify-between border-b border-surface-200 p-4 dark:border-surface-800">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Internship offers</h3>
          {companies.length === 0 && !loading && (
            <p className="mt-0.5 text-xs text-surface-400">An offer belongs to a company, so creating your first offer will ask for one.</p>
          )}
        </div>
        <button className="btn-primary" onClick={() => (companies.length === 0 ? setCreatingCompanyFirst(true) : setEditing({ offer: null }))}>
          <Plus size={16} className="mr-1.5" /> New offer
        </button>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
      ) : offers.length === 0 ? (
        <div className="py-12 text-center text-sm text-surface-400">No offers yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-2">Title</th>
                <th className="px-4 py-2">Company</th>
                <th className="px-4 py-2">Positions</th>
                <th className="px-4 py-2">Applications</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {offers.map((o) => (
                <tr key={o.id}>
                  <td className="px-4 py-2 font-medium">{o.title}{o.deadline && <span className="block text-xs font-normal text-surface-400">Deadline {o.deadline}</span>}</td>
                  <td className="px-4 py-2 text-surface-500">{o.companyName ?? '—'}</td>
                  <td className="px-4 py-2">{o.positions}</td>
                  <td className="px-4 py-2">{o.applicationCount}</td>
                  <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${OFFER_STATUS_CLS[o.status]}`}>{OFFER_STATUS_LABEL[o.status]}</span></td>
                  <td className="px-4 py-2">
                    <div className="flex justify-end gap-1">
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing({ offer: o })}><Pencil size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => remove(o)}><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <OfferModal offer={editing.offer} companies={companies} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
      )}
      {creatingCompanyFirst && (
        <CompanyModal
          company={null}
          onClose={() => setCreatingCompanyFirst(false)}
          onSaved={async () => {
            setCreatingCompanyFirst(false);
            await reload();
            setEditing({ offer: null });
          }}
        />
      )}
    </div>
  );
}

function OfferModal({ offer, companies, onClose, onSaved }: { offer: Offer | null; companies: Company[]; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState<OfferInput>({
    companyId: offer?.companyId ?? companies[0]?.id ?? '',
    title: offer?.title ?? '',
    description: offer?.description ?? '',
    duration: offer?.duration ?? '',
    location: offer?.location ?? '',
    skills: offer?.skills ?? '',
    positions: offer?.positions ?? 1,
    deadline: offer?.deadline ?? '',
    status: offer?.status ?? 'draft',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof OfferInput>(k: K, v: OfferInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.companyId) throw new Error('Please select a company');
      if (!form.title.trim()) throw new Error('Title is required');
      const payload = { ...form, deadline: form.deadline || undefined };
      if (offer) await apiUpdateOffer(offer.id, payload);
      else await apiCreateOffer(payload);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{offer ? 'Edit offer' : 'New offer'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Company</label>
            <select className="field" value={form.companyId} onChange={(e) => set('companyId', e.target.value)} required>
              <option value="">Select a company…</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Title</label>
            <input className="field" value={form.title} onChange={(e) => set('title', e.target.value)} required />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Description</label>
            <textarea className="field" rows={2} value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Duration</label>
            <input className="field" value={form.duration ?? ''} onChange={(e) => set('duration', e.target.value)} placeholder="e.g. 3 months" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Location</label>
            <input className="field" value={form.location ?? ''} onChange={(e) => set('location', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Required skills</label>
            <input className="field" value={form.skills ?? ''} onChange={(e) => set('skills', e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Positions</label>
            <input className="field" type="number" min={1} value={form.positions ?? 1} onChange={(e) => set('positions', Number(e.target.value))} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Application deadline</label>
            <input className="field" type="date" value={form.deadline ?? ''} onChange={(e) => set('deadline', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Status</label>
            <select className="field" value={form.status} onChange={(e) => set('status', e.target.value as OfferStatus)}>
              {OFFER_STATUSES.map((s) => <option key={s} value={s}>{OFFER_STATUS_LABEL[s]}</option>)}
            </select>
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} Save</button>
        </div>
      </form>
    </Overlay>
  );
}

const APPLICATION_STATUS_LABEL: Record<ApplicationStatus, string> = {
  submitted: 'Submitted', under_review: 'Under review', accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn',
};
const APPLICATION_STATUS_CLS: Record<ApplicationStatus, string> = {
  submitted: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  under_review: 'bg-sky-100 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  accepted: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  withdrawn: 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400',
};

function ApplicationsSection() {
  const toast = useToast();
  const [applications, setApplications] = useState<Application[]>([]);
  const [statusFilter, setStatusFilter] = useState<'' | ApplicationStatus>('');
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState<Application | null>(null);

  async function reload() {
    setLoading(true);
    try { setApplications(await apiListApplications(statusFilter ? { status: statusFilter } : undefined)); } catch (e) { toast((e as Error).message, 'error'); } finally { setLoading(false); }
  }
  useEffect(() => { reload(); }, [statusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function setStatus(a: Application, status: ApplicationStatus) {
    try {
      await apiUpdateApplicationStatus(a.id, status);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-3">
      <select className="field max-w-xs" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as '' | ApplicationStatus)}>
        <option value="">All statuses</option>
        {(['submitted', 'under_review', 'accepted', 'rejected', 'withdrawn'] as const).map((s) => <option key={s} value={s}>{APPLICATION_STATUS_LABEL[s]}</option>)}
      </select>
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : applications.length === 0 ? (
          <div className="py-12 text-center text-sm text-surface-400">No applications yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Student</th>
                  <th className="px-4 py-2">Offer</th>
                  <th className="px-4 py-2">Applied</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {applications.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2 font-medium">{a.studentName ?? a.studentId}</td>
                    <td className="px-4 py-2 text-surface-500">{a.offerTitle ?? '—'}<span className="block text-xs">{a.companyName}</span></td>
                    <td className="px-4 py-2 text-xs text-surface-500">{a.appliedAt.slice(0, 10)}</td>
                    <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${APPLICATION_STATUS_CLS[a.status]}`}>{APPLICATION_STATUS_LABEL[a.status]}</span></td>
                    <td className="px-4 py-2">
                      {(a.status === 'submitted' || a.status === 'under_review') && (
                        <div className="flex justify-end gap-1">
                          {a.status === 'submitted' && (
                            <button className="rounded-lg px-2 py-1 text-xs font-semibold text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-500/10" onClick={() => setStatus(a, 'under_review')}>Review</button>
                          )}
                          <button className="rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10" onClick={() => setAccepting(a)}>Accept</button>
                          <button className="rounded-lg px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10" onClick={() => setStatus(a, 'rejected')}>Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {accepting && (
        <AcceptApplicationModal
          application={accepting}
          onClose={() => setAccepting(null)}
          onAccepted={async () => { setAccepting(null); toast('Application accepted, internship created', 'success'); await reload(); }}
        />
      )}
    </div>
  );
}

function AcceptApplicationModal({ application, onClose, onAccepted }: { application: Application; onClose: () => void; onAccepted: () => void | Promise<void> }) {
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!endDate) throw new Error('End date is required');
      await apiUpdateApplicationStatus(application.id, 'accepted', { startDate, endDate });
      await onAccepted();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Accept application</h2>
        <p className="text-sm text-surface-500">{application.studentName ?? application.studentId} · {application.offerTitle}. Accepting creates an internship record for these dates.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Start date</label>
            <input className="field" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">End date</label>
            <input className="field" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} Accept & place</button>
        </div>
      </form>
    </Overlay>
  );
}

/* ============================ 4. Tableau de bord ============================ */

function DashboardTab() {
  const toast = useToast();
  const [dashboard, setDashboard] = useState<InternshipDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiInternshipDashboard().then(setDashboard).catch((e) => toast((e as Error).message, 'error')).finally(() => setLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>;
  if (!dashboard) return null;

  const maxStatus = Math.max(1, ...Object.values(dashboard.internships.byStatus));
  const maxCompany = Math.max(1, ...dashboard.topCompanies.map((c) => c.internshipCount));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="card"><p className="text-sm text-surface-500">Internships</p><p className="mt-2 text-2xl font-bold">{dashboard.internships.total}</p></div>
        <div className="card"><p className="text-sm text-surface-500">Companies</p><p className="mt-2 text-2xl font-bold">{dashboard.companies}</p></div>
        <div className="card"><p className="text-sm text-surface-500">Published offers</p><p className="mt-2 text-2xl font-bold">{dashboard.offers.published}<span className="text-sm font-normal text-surface-400"> / {dashboard.offers.total}</span></p></div>
        <div className="card"><p className="text-sm text-surface-500">Pending applications</p><p className="mt-2 text-2xl font-bold text-amber-600 dark:text-amber-400">{dashboard.applications.submitted + dashboard.applications.underReview}</p></div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card space-y-3">
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Internships by status</h3>
          {([
            { label: 'Planned', value: dashboard.internships.byStatus.planned, cls: 'bg-surface-400' },
            { label: 'In progress', value: dashboard.internships.byStatus.inProgress, cls: 'bg-brand-500' },
            { label: 'Completed', value: dashboard.internships.byStatus.completed, cls: 'bg-emerald-500' },
            { label: 'Cancelled', value: dashboard.internships.byStatus.cancelled, cls: 'bg-red-500' },
          ]).map((r) => (
            <div key={r.label}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-surface-600 dark:text-surface-300">{r.label}</span>
                <span className="font-semibold">{r.value}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                <div className={`h-full rounded-full ${r.cls}`} style={{ width: `${(r.value / maxStatus) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>

        <div className="card space-y-3">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-surface-800 dark:text-surface-200"><Building2 size={15} /> Top companies</h3>
          {dashboard.topCompanies.length === 0 ? (
            <p className="text-sm text-surface-400">No internships yet.</p>
          ) : dashboard.topCompanies.map((c) => (
            <div key={c.companyId ?? c.companyName}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-surface-600 dark:text-surface-300">{c.companyName}</span>
                <span className="font-semibold">{c.internshipCount}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                <div className="h-full rounded-full bg-brand-500" style={{ width: `${(c.internshipCount / maxCompany) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card space-y-3">
        <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Applications funnel</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([
            { label: 'Submitted', value: dashboard.applications.submitted },
            { label: 'Under review', value: dashboard.applications.underReview },
            { label: 'Accepted', value: dashboard.applications.accepted },
            { label: 'Rejected', value: dashboard.applications.rejected },
          ]).map((c) => (
            <div key={c.label} className="rounded-lg border border-surface-200 p-3 text-center dark:border-surface-700">
              <p className="text-xs text-surface-500">{c.label}</p>
              <p className="mt-1 text-xl font-bold">{c.value}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

