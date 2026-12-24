import { useEffect, useState, FormEvent } from 'react';
import { Target, Plus, Loader2, Pencil, Trash2, X, Link2, BookMarked, ClipboardCheck } from 'lucide-react';
import {
  apiListCompetencies, apiCreateCompetency, apiUpdateCompetency, apiDeleteCompetency, apiCompetencyCourses, apiMapCompetencyCourse, apiUnmapCompetencyCourse,
  apiStudentCompetencies, apiAssessStudent, apiListCourses, apiListStudents,
  Competency, CompetencyInput, CompetencyLevel, MappedCourse, StudentCompetency, StudentCompetencyLevel, Course, Student,
} from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { Overlay } from '../components/ui/Modal';
import { PageTabs } from '../components/ui/Tabs';
import { useAuth } from '../auth';

const LEVELS: CompetencyLevel[] = ['beginner', 'intermediate', 'advanced', 'expert'];
const SC_LEVELS: StudentCompetencyLevel[] = ['not-assessed', 'beginner', 'intermediate', 'advanced', 'expert'];
/** Competency levels (CompetencyLevel / StudentCompetencyLevel); an unknown value shows as stored. */
const LEVEL_LABEL: Record<string, TranslationKey> = {
  'not-assessed': msg('Not assessed'),
  beginner: msg('Beginner'),
  intermediate: msg('Intermediate'),
  advanced: msg('Advanced'),
  expert: msg('Expert'),
};
const LEVEL_CLS: Record<string, string> = {
  beginner: 'bg-navy-50 text-navy-700 dark:bg-navy-400/10 dark:text-navy-300',
  intermediate: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  advanced: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
  expert: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
};

export function CompetenciesPage() {
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('competencies');
  const { t } = useI18n();
  const { user } = useAuth();
  // Assessing is the school's work: the server refuses it to students and parents (feedback #747).
  const mayAssess = user?.role !== 'Student' && user?.role !== 'Parent';
  const [tab, setTab] = useState<'list' | 'assess'>('list');
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">{t('Define competencies, map them to courses, and assess student levels (ISO 21001 clause 7.2).')}</p>
      </div>
      {mayAssess ? (
        <PageTabs
          label={t('Competency sections')}
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'list' as const, label: t('Competencies'), icon: <Target size={16} /> },
            { key: 'assess' as const, label: t('Assess Students'), icon: <ClipboardCheck size={16} /> },
          ]}
        >
          {tab === 'list' ? <CompetencyList /> : <AssessTab />}
        </PageTabs>
      ) : <CompetencyList />}
    </div>
  );
}

function CompetencyList() {
  const { t } = useI18n();
  // Catalogue authoring is staff work. Everything here rendered unconditionally
  // before — the route's AdminOnly wrapper was the only thing preventing a
  // scoped role from seeing Add/Edit/Delete/Map, which is a fragile place for
  // the guarantee to live.
  const mayWrite = useStaffWrite('competency');
  const [rows, setRows] = useState<Competency[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ comp: Competency | null } | null>(null);
  const [mapping, setMapping] = useState<Competency | null>(null);

  async function reload() { try { setRows(await apiListCompetencies()); } catch (e) { setError((e as Error).message); } }
  useEffect(() => { reload(); }, []);

  return (
    <div className="space-y-4">
      {mayWrite && <div className="flex justify-end"><button className="btn-primary" onClick={() => setEditing({ comp: null })}><Plus size={16} className="mr-1.5" /> {t('Add Competency')}</button></div>}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="card p-0 overflow-hidden overflow-x-auto">
        {rows === null ? <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
          : rows.length === 0 ? <div className="flex flex-col items-center gap-2 py-12 text-center"><Target size={26} className="text-surface-400" /><p className="text-sm text-surface-500">{t('No competencies.')}</p></div>
          : (
            <table className="w-full text-sm">
              <thead><tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800"><th className="px-4 py-3 font-medium">{t('Code')}</th><th className="px-4 py-3 font-medium">{t('Name')}</th><th className="px-4 py-3 font-medium">{t('Level')}</th><th className="px-4 py-3 font-medium">{t('Category')}</th><th className="px-4 py-3 font-medium">{t('Courses')}</th><th className="px-4 py-3 font-medium text-right">{t('Actions')}</th></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-mono font-medium">{c.code}</td>
                    <td className="px-4 py-3">{c.name}</td>
                    <td className="px-4 py-3">{c.level ? <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${LEVEL_CLS[c.level]}`}>{LEVEL_LABEL[c.level] ? t(LEVEL_LABEL[c.level]) : c.level}</span> : <span className="text-surface-400">—</span>}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.category ?? '—'}</td>
                    <td className="px-4 py-3 text-surface-500"><span className="inline-flex items-center gap-1"><BookMarked size={14} />{c.courseCount}</span></td>
                    <td className="px-4 py-3"><div className="flex items-center justify-end gap-1">
                      {mayWrite ? (<>
                        <button className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setMapping(c)}><Link2 size={13} /> {t('Courses')}</button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing({ comp: c })}><Pencil size={15} /></button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={async () => { await apiDeleteCompetency(c.id).catch((e) => setError((e as Error).message)); await reload(); }}><Trash2 size={15} /></button>
                      </>) : <span className="text-xs text-surface-400">—</span>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {editing && <CompetencyModal comp={editing.comp} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {mapping && <MappingModal comp={mapping} onClose={() => setMapping(null)} onChanged={reload} />}
    </div>
  );
}

function CompetencyModal({ comp, onClose, onSaved }: { comp: Competency | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [form, setForm] = useState<CompetencyInput>({ code: comp?.code ?? '', name: comp?.name ?? '', description: comp?.description ?? '', level: comp?.level ?? undefined, category: comp?.category ?? '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof CompetencyInput>(k: K, v: CompetencyInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  async function onSubmit(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError(null);
    try {
      const payload: CompetencyInput = { code: form.code.trim(), name: form.name.trim(), description: (form.description ?? '').toString().trim() || null, level: form.level || null, category: (form.category ?? '').toString().trim() || null };
      if (comp) await apiUpdateCompetency(comp.id, payload);
      else await apiCreateCompetency({ code: payload.code, name: payload.name, description: payload.description ?? undefined, level: payload.level ?? undefined, category: payload.category ?? undefined });
      await onSaved();
    } catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  }
  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{comp ? t('Edit competency') : t('Add competency')}</h2><button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Code')}</label><input className="field" value={form.code} onChange={(e) => set('code', e.target.value)} required /></div>
          <div><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Level')}</label><select className="field" value={form.level ?? ''} onChange={(e) => set('level', (e.target.value || undefined) as CompetencyLevel | undefined)}><option value="">—</option>{LEVELS.map((l) => (<option key={l} value={l}>{t(LEVEL_LABEL[l])}</option>))}</select></div>
          <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label><input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required /></div>
          <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Category')}</label><input className="field" value={form.category ?? ''} onChange={(e) => set('category', e.target.value)} placeholder={t('e.g. Cognitive')} /></div>
          <div className="sm:col-span-2"><label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Description')}</label><textarea className="field min-h-[60px]" value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} /></div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? t('Saving…') : comp ? t('Save') : t('Add')}</button></div>
      </form>
    </Overlay>
  );
}

function MappingModal({ comp, onClose, onChanged }: { comp: Competency; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [courses, setCourses] = useState<Course[]>([]);
  const [mapped, setMapped] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    apiListCourses().then(setCourses).catch(() => setCourses([]));
    apiCompetencyCourses(comp.id).then((m: MappedCourse[]) => setMapped(new Set(m.map((c) => String(c.courseId))))).catch(() => setMapped(new Set()));
  }, [comp.id]);
  async function toggle(courseId: string) {
    if (!mapped) return;
    setBusy(true);
    try {
      if (mapped.has(courseId)) { await apiUnmapCompetencyCourse(comp.id, courseId); mapped.delete(courseId); }
      else { await apiMapCompetencyCourse(comp.id, courseId); mapped.add(courseId); }
      setMapped(new Set(mapped));
      await onChanged();
    } finally { setBusy(false); }
  }
  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{t('Map courses — {code}', { code: comp.code })}</h2><button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button></div>
        {mapped === null ? <div className="flex items-center gap-2 py-4 text-surface-500"><Loader2 size={16} className="animate-spin" /> {t('Loading…')}</div>
          : courses.length === 0 ? <p className="py-4 text-sm text-surface-400">{t('No courses available.')}</p>
          : (
            <ul className="max-h-72 space-y-1 overflow-auto">
              {courses.map((c) => (
                <li key={c.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-surface-50 dark:hover:bg-surface-800">
                    <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={mapped.has(String(c.id))} disabled={busy} onChange={() => toggle(String(c.id))} />
                    <span className="font-medium">{c.name}</span><span className="text-xs text-surface-400">{c.code}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
      </div>
    </Overlay>
  );
}

function AssessTab() {
  const { t } = useI18n();
  const mayWrite = useStaffWrite('competency');
  const [students, setStudents] = useState<Student[]>([]);
  const [competencies, setCompetencies] = useState<Competency[]>([]);
  const [studentId, setStudentId] = useState('');
  const [levels, setLevels] = useState<Map<string, StudentCompetencyLevel>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiListStudents().then(setStudents).catch(() => setStudents([]));
    apiListCompetencies().then(setCompetencies).catch(() => setCompetencies([]));
  }, []);

  useEffect(() => {
    if (!studentId) { setLevels(new Map()); return; }
    setLoading(true);
    apiStudentCompetencies(studentId).then((rows: StudentCompetency[]) => {
      setLevels(new Map(rows.map((r) => [String(r.competencyId), r.level])));
    }).catch(() => setLevels(new Map())).finally(() => setLoading(false));
  }, [studentId]);

  async function setLevel(competencyId: string, level: StudentCompetencyLevel) {
    if (!studentId) return;
    try {
      await apiAssessStudent(studentId, { competencyId, level });
      setLevels((m) => new Map(m).set(competencyId, level));
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Student')}</label>
        <select className="field max-w-sm" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
          <option value="">{t('Select a student…')}</option>
          {students.map((s) => (<option key={s.id} value={s.id}>{s.name} · {s.email}</option>))}
        </select>
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {studentId && (
        <div className="card p-0 overflow-hidden overflow-x-auto">
          {loading ? <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
            : competencies.length === 0 ? <div className="py-12 text-center text-sm text-surface-500">{t('No competencies defined yet.')}</div>
            : (
              <table className="w-full text-sm">
                <thead><tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800"><th className="px-4 py-3 font-medium">{t('Code')}</th><th className="px-4 py-3 font-medium">{t('Competency')}</th><th className="px-4 py-3 font-medium">{t('Level')}</th></tr></thead>
                <tbody>
                  {competencies.map((c) => (
                    <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-mono font-medium">{c.code}</td>
                      <td className="px-4 py-3">{c.name}</td>
                      <td className="px-4 py-3">
                        {/* Read-only callers see the level, not an editable control.
                            The backend already refuses the write (iso.controllers
                            calls scope.assertMayWrite), so an enabled select was
                            only ever an invitation to a failed save. */}
                        {mayWrite ? (
                          <select className="field h-9 w-40 py-0" value={levels.get(String(c.id)) ?? 'not-assessed'} onChange={(e) => setLevel(String(c.id), e.target.value as StudentCompetencyLevel)}>
                            {SC_LEVELS.map((l) => (<option key={l} value={l}>{t(LEVEL_LABEL[l])}</option>))}
                          </select>
                        ) : (
                          <span className="text-surface-600 dark:text-surface-300">{(() => { const l = levels.get(String(c.id)) ?? 'not-assessed'; return LEVEL_LABEL[l] ? t(LEVEL_LABEL[l]) : l; })()}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      )}
    </div>
  );
}

