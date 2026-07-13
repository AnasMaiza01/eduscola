import { useEffect, useMemo, useState, FormEvent } from 'react';
import { ShieldCheck, Plus, Loader2, Pencil, Trash2, X, Search, CheckCircle2, FileCheck2, ClipboardList } from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import {
  apiListRequirements, apiCreateRequirement, apiUpdateRequirement, apiDeleteRequirement, apiCompliance,
  apiListAudits, apiCreateAudit, apiUpdateAudit, apiCompleteAudit, apiDeleteAudit,
  IsoRequirement, IsoRequirementInput, IsoRequirementStatus, IsoComplianceSummary, Audit, AuditInput,
} from '../api';

const REQ_STATUSES: IsoRequirementStatus[] = ['draft', 'implemented', 'under-review', 'compliant', 'non-compliant'];
const STATUS_CLS: Record<IsoRequirementStatus, string> = {
  draft: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  implemented: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  'under-review': 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  compliant: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  'non-compliant': 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

export function IsoPage() {
  const [tab, setTab] = useState<'overview' | 'requirements' | 'audits'>('overview');
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">ISO 21001</h1>
        <p className="mt-1 text-surface-500">Track requirements, evidence and internal audits toward ISO 21001:2018 compliance.</p>
      </div>
      <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
        {(['overview', 'requirements', 'audits'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={'border-b-2 px-4 py-2.5 text-sm font-medium capitalize transition ' + (tab === t ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}>{t}</button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'requirements' && <Requirements />}
      {tab === 'audits' && <Audits />}
    </div>
  );
}

function Overview() {
  const [s, setS] = useState<IsoComplianceSummary | null>(null);
  useEffect(() => { apiCompliance().then(setS).catch(() => setS(null)); }, []);
  if (!s) return <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>;
  const pie = [
    { name: 'Compliant', value: s.compliant, color: '#10b981' },
    { name: 'Non-compliant', value: s.nonCompliant, color: '#ef4444' },
    { name: 'In progress', value: s.inProgress, color: '#f59e0b' },
  ];
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Total" value={s.total} tone="text-brand-700 dark:text-brand-300" />
        <Stat label="Compliant" value={s.compliant} tone="text-emerald-600 dark:text-emerald-400" />
        <Stat label="Non-compliant" value={s.nonCompliant} tone="text-red-600 dark:text-red-400" />
        <Stat label="In progress" value={s.inProgress} tone="text-amber-600 dark:text-amber-400" />
      </div>
      <div className="card">
        <h2 className="mb-2 text-sm font-semibold">Compliance</h2>
        {s.total === 0 ? <p className="py-8 text-center text-sm text-surface-400">No requirements yet.</p> : (
          <div className="flex items-center gap-6">
            <div className="relative">
              <ResponsiveContainer width={180} height={180}>
                <PieChart>
                  <Pie data={pie} dataKey="value" innerRadius={60} outerRadius={85} paddingAngle={2}>
                    {pie.map((p) => (<Cell key={p.name} fill={p.color} />))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 grid place-items-center"><span className="text-2xl font-bold">{s.percentage}%</span></div>
            </div>
            <ul className="space-y-1.5 text-sm">
              {pie.map((p) => (<li key={p.name} className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm" style={{ background: p.color }} />{p.name}<span className="text-surface-500">({p.value})</span></li>))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function Requirements() {
  const [rows, setRows] = useState<IsoRequirement[] | null>(null);
  const [status, setStatus] = useState<'' | IsoRequirementStatus>('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ req: IsoRequirement | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    try { setRows(await apiListRequirements({ status: status || undefined })); } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { reload(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = useMemo(() => (rows ?? []).filter((r) => !search || r.clause.includes(search) || r.title.toLowerCase().includes(search.toLowerCase())), [rows, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" /><input className="field h-9 w-48 pl-9" placeholder="Clause or title" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <select className="field h-9 py-0" value={status} onChange={(e) => setStatus(e.target.value as '' | IsoRequirementStatus)}>
            <option value="">All statuses</option>
            {REQ_STATUSES.map((s) => (<option key={s} value={s}>{s}</option>))}
          </select>
        </div>
        <button className="btn-primary" onClick={() => setEditing({ req: null })}><Plus size={16} className="mr-1.5" /> Add Requirement</button>
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="card p-0 overflow-hidden overflow-x-auto">
        {rows === null ? <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
          : filtered.length === 0 ? <div className="flex flex-col items-center gap-2 py-12 text-center"><ShieldCheck size={26} className="text-surface-400" /><p className="text-sm text-surface-500">No requirements.</p></div>
          : (
            <table className="w-full text-sm">
              <thead><tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800"><th className="px-4 py-3 font-medium">Clause</th><th className="px-4 py-3 font-medium">Title</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 font-medium">Evidence</th><th className="px-4 py-3 font-medium text-right">Actions</th></tr></thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-mono font-medium">{r.clause}</td>
                    <td className="px-4 py-3">{r.title}{r.kpi && <span className="block text-xs text-surface-400">KPI: {r.kpi}</span>}</td>
                    <td className="px-4 py-3"><span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[r.status]}`}>{r.status}</span></td>
                    <td className="px-4 py-3 text-surface-500"><span className="inline-flex items-center gap-1"><FileCheck2 size={14} />{r.evidence.length}</span></td>
                    <td className="px-4 py-3"><div className="flex items-center justify-end gap-1">
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing({ req: r })}><Pencil size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={async () => { await apiDeleteRequirement(r.id).catch((e) => setError((e as Error).message)); await reload(); }}><Trash2 size={15} /></button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {editing && <RequirementModal req={editing.req} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
    </div>
  );
}

function RequirementModal({ req, onClose, onSaved }: { req: IsoRequirement | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState<IsoRequirementInput>({ clause: req?.clause ?? '', title: req?.title ?? '', description: req?.description ?? '', status: req?.status ?? 'draft', kpi: req?.kpi ?? '' });
  const [evidence, setEvidence] = useState<string[]>(req?.evidence ?? []);
  const [newEv, setNewEv] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof IsoRequirementInput>(k: K, v: IsoRequirementInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true); setError(null);
    try {
      const payload: IsoRequirementInput = { clause: form.clause.trim(), title: form.title.trim(), description: (form.description ?? '').toString().trim() || null, status: form.status, kpi: (form.kpi ?? '').toString().trim() || null, evidence };
      if (req) await apiUpdateRequirement(req.id, payload);
      else await apiCreateRequirement({ clause: payload.clause, title: payload.title, description: payload.description ?? undefined, status: payload.status, kpi: payload.kpi ?? undefined, evidence });
      await onSaved();
    } catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{req ? 'Edit requirement' : 'Add requirement'}</h2><button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Clause</label><input className="field" value={form.clause} onChange={(e) => set('clause', e.target.value)} placeholder="e.g. 4.1" required /></div>
          <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Status</label><select className="field" value={form.status} onChange={(e) => set('status', e.target.value as IsoRequirementStatus)}>{REQ_STATUSES.map((s) => (<option key={s} value={s}>{s}</option>))}</select></div>
          <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Title</label><input className="field" value={form.title} onChange={(e) => set('title', e.target.value)} required /></div>
          <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Description</label><textarea className="field min-h-[60px]" value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} /></div>
          <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">KPI</label><input className="field" value={form.kpi ?? ''} onChange={(e) => set('kpi', e.target.value)} /></div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Evidence</label>
          <ul className="mb-2 space-y-1">{evidence.map((ev, i) => (<li key={i} className="flex items-center justify-between rounded-md bg-surface-50 px-2.5 py-1.5 text-xs dark:bg-surface-800"><a href={ev} target="_blank" rel="noreferrer" className="truncate text-brand-700 hover:underline dark:text-brand-300">{ev}</a><button type="button" className="text-red-500" onClick={() => setEvidence((e) => e.filter((_, j) => j !== i))}><X size={13} /></button></li>))}</ul>
          <div className="flex gap-2"><input className="field flex-1" value={newEv} onChange={(e) => setNewEv(e.target.value)} placeholder="https://evidence-url" /><button type="button" className="rounded-lg border border-surface-300 px-3 text-sm dark:border-surface-700" onClick={() => { if (newEv.trim()) { setEvidence((e) => [...e, newEv.trim()]); setNewEv(''); } }}>Add</button></div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button><button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? 'Saving…' : req ? 'Save' : 'Add'}</button></div>
      </form>
    </Overlay>
  );
}

function Audits() {
  const [rows, setRows] = useState<Audit[] | null>(null);
  const [editing, setEditing] = useState<{ audit: Audit | null } | null>(null);
  const [completing, setCompleting] = useState<Audit | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function reload() { try { setRows(await apiListAudits()); } catch (e) { setError((e as Error).message); } }
  useEffect(() => { reload(); }, []);
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button className="btn-primary" onClick={() => setEditing({ audit: null })}><Plus size={16} className="mr-1.5" /> Schedule Audit</button></div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="card p-0 overflow-hidden overflow-x-auto">
        {rows === null ? <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
          : rows.length === 0 ? <div className="flex flex-col items-center gap-2 py-12 text-center"><ClipboardList size={26} className="text-surface-400" /><p className="text-sm text-surface-500">No audits.</p></div>
          : (
            <table className="w-full text-sm">
              <thead><tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800"><th className="px-4 py-3 font-medium">Audit</th><th className="px-4 py-3 font-medium">Date</th><th className="px-4 py-3 font-medium">Scope</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 font-medium text-right">Actions</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">{a.title}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{a.date}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{a.scope}</td>
                    <td className="px-4 py-3"><span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${a.status === 'completed' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : a.status === 'in-progress' ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300' : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}`}>{a.status}</span></td>
                    <td className="px-4 py-3"><div className="flex items-center justify-end gap-1">
                      {a.status !== 'completed' && <button className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10" onClick={() => setCompleting(a)}>Complete</button>}
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing({ audit: a })}><Pencil size={15} /></button>
                      <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={async () => { await apiDeleteAudit(a.id).catch((e) => setError((e as Error).message)); await reload(); }}><Trash2 size={15} /></button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {editing && <AuditModal audit={editing.audit} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {completing && <CompleteAuditModal audit={completing} onClose={() => setCompleting(null)} onSaved={async () => { setCompleting(null); await reload(); }} />}
    </div>
  );
}

function AuditModal({ audit, onClose, onSaved }: { audit: Audit | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState<AuditInput>({ title: audit?.title ?? '', date: audit?.date ?? '', scope: audit?.scope ?? '', status: audit?.status ?? 'scheduled' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof AuditInput>(k: K, v: AuditInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  async function onSubmit(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError(null);
    try { const payload = { title: form.title.trim(), date: form.date, scope: form.scope.trim(), status: form.status }; if (audit) await apiUpdateAudit(audit.id, payload); else await apiCreateAudit(payload); await onSaved(); }
    catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  }
  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{audit ? 'Edit audit' : 'Schedule audit'}</h2><button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button></div>
        <div className="space-y-4">
          <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Title</label><input className="field" value={form.title} onChange={(e) => set('title', e.target.value)} required /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Date</label><input className="field" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} required /></div>
            <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Status</label><select className="field" value={form.status} onChange={(e) => set('status', e.target.value as AuditInput['status'])}><option value="scheduled">scheduled</option><option value="in-progress">in-progress</option><option value="completed">completed</option></select></div>
          </div>
          <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Scope</label><input className="field" value={form.scope} onChange={(e) => set('scope', e.target.value)} required /></div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button><button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? 'Saving…' : audit ? 'Save' : 'Schedule'}</button></div>
      </form>
    </Overlay>
  );
}

function CompleteAuditModal({ audit, onClose, onSaved }: { audit: Audit; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [findings, setFindings] = useState(audit.findings ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><CheckCircle2 size={18} className="text-emerald-600" /> Complete audit</h2>
        <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Findings</label><textarea className="field min-h-[80px]" value={findings} onChange={(e) => setFindings(e.target.value)} placeholder="Summary of findings" /></div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60" disabled={busy} onClick={async () => { setBusy(true); try { await apiCompleteAudit(audit.id, { findings: findings.trim() || undefined }); await onSaved(); } catch (e) { setError((e as Error).message); setBusy(false); } }}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <CheckCircle2 size={16} className="mr-1.5" />} Complete
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return <div className="card"><p className="text-sm text-surface-500">{label}</p><p className={`mt-1 text-2xl font-bold ${tone}`}>{value}</p></div>;
}
function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>{children}</div>;
}
