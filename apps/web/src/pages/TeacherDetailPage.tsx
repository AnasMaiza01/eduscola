import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, ArrowLeftRight, GraduationCap, Loader2, Pencil, Save, X, BookOpen, BookMarked, Clock, CalendarDays,
  User, Contact, Info, Mail, Phone, Briefcase, Users, DoorOpen, FileText, LucideIcon,
} from 'lucide-react';
import {
  apiGetTeacher,
  apiUpdateTeacher,
  apiListCourses, apiListModules, Module,
  apiPlanningWeek, apiListAllCourseTeachers, apiListSeances, CourseTeacherAssignment, PlanningWeek,
  apiTeacherHoursSummary,
  apiListTeacherSessions,
  TeacherDetail,
  Course,
  TeacherSession,
} from '../api';
import { useSubscription } from '../subscription';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { ImpersonateButton } from '../components/ImpersonateButton';
import { EntityPicker, PickerOption } from '../components/EntityPicker';
import { splitFullName, sameWords } from '../utils/fullName';
import { useAcademicYear } from '../academic-year';
import { toDateInput, FieldDef } from '../components/RecordDetail';
import { ProfileHeader, HeaderFact, ProfileTabs, InitialsAvatar, SectionTitle as ProfileSectionTitle } from '../components/ProfileLayout';
import { TeacherFilesTab } from '../components/TeacherFilesTab';

/**
 * The full record for one teacher, organised into tabs: the record itself
 * (Informations), their weekly timetable (Emploi du temps), the courses they
 * teach (Matières) and their clocked hours (Heures).
 *
 * Reached by clicking a row on the Teachers page. Authorisation is the gateway's
 * `assertTeacher` on GET /teachers/:id, which means Admin/Manager see anyone and
 * a Teacher sees only themselves — so this page doubles as a teacher's own
 * profile without a second route, and the Emploi du temps/Matières/Heures tabs
 * are exactly the backend support a future teacher portal needs.
 *
 * `name` is deliberately not editable here: the plugin recomposes it from
 * first_name + last_name on save, so exposing it would let the two drift apart
 * (the list renders `name`).
 */

type Tab = 'info' | 'timetable' | 'courses' | 'hours' | 'files';
const TABS: Array<{ id: Tab; label: TranslationKey; icon: LucideIcon }> = [
  { id: 'info', label: msg('Information'), icon: Info },
  { id: 'timetable', label: msg('Timetable'), icon: CalendarDays },
  { id: 'courses', label: msg('Subjects'), icon: BookMarked },
  { id: 'hours', label: msg('Hours'), icon: Clock },
  { id: 'files', label: msg('Files'), icon: FileText },
];

const SECTION_ICON: Record<string, LucideIcon> = { Identity: User, Contact, Teaching: BookOpen };
const CONTRACT_LABEL: Record<string, TranslationKey> = { permanent: msg('Permanent'), vacataire: msg('Part-time'), contractuel: msg('Fixed-term') };
/** A form field whose label is interface text (translated where it is rendered). */
type LabelledField = FieldDef & { label: TranslationKey };

const SESSION_STATUS_LABEL: Record<string, TranslationKey> = {
  planned: msg('sessionStatus::Planned'), 'in-progress': msg('In progress'), completed: msg('sessionStatus::Completed'), cancelled: msg('Cancelled'),
};
const DAY_LABEL: TranslationKey[] = [msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday'), msg('Sunday')];

const TEACHER_TYPES = ['permanent', 'vacataire', 'contractuel'];
const TEACHER_TITLES = ['M.', 'Mme', 'Dr.', 'Prof.'];

function BackLink() {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <button
      onClick={() => navigate('/dashboard/pedagogiques?tab=teachers')}
      className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
    >
      <ArrowLeft size={15} /> {t('Back to teachers')}
    </button>
  );
}

export function TeacherDetailPage() {
  const { id = '' } = useParams();
  const { t, formatNumber } = useI18n();
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('teachers');
  const { academicYearId } = useAcademicYear();

  const [tab, setTab] = useState<Tab>('info');
  const [teacher, setTeacher] = useState<TeacherDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // Prénom/Nom were GUESSED from the full name — the form offers a swap.
  const [namesGuessed, setNamesGuessed] = useState(false);

  // Tab payloads — null until the tab is first opened (then kept, so switching
  // back does not refetch).
  // The teacher's séances for the current week (Planning is the timetable's
  // source since feedback #418; the old timetable slots are no longer kept).
  const [timetable, setTimetable] = useState<PlanningWeek | null>(null);
  // (class, subject) pairs this teacher is assigned to in Pédagogiques → Affectation.
  const [affectations, setAffectations] = useState<CourseTeacherAssignment[] | null>(null);
  const [courses, setCourses] = useState<Course[] | null>(null);
  // Matières this teacher teaches in Planning séances, every academic year —
  // the other place an admin "assigns" a teacher to a subject (feedback #454).
  const [seanceSubjects, setSeanceSubjects] = useState<string[]>([]);
  // Every course/subject regardless of year — feeds the Subject multi-select while editing.
  const [allCourses, setAllCourses] = useState<Course[] | null>(null);
  // The programmes' study plans (every module belongs to one) — the main
  // source of "subjects known from programmes" (feedback #428).
  const [allModules, setAllModules] = useState<Module[] | null>(null);
  const [hours, setHours] = useState<{ summary: { totalHours: number; sessionCount: number } | null; sessions: TeacherSession[] | null }>({ summary: null, sessions: null });

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetTeacher(id)
      .then((t) => { if (live) setTeacher(t); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    // Best-effort: a role that may not list every affectation just sees none.
    apiListAllCourseTeachers()
      .then((a) => live && setAffectations(a.filter((x) => String(x.teacherId) === String(id))))
      .catch(() => live && setAffectations([]));
    apiListSeances({ professeurId: id })
      .then((rows) => live && setSeanceSubjects(rows.map((r) => r.matiereName ?? '').filter(Boolean)))
      .catch(() => live && setSeanceSubjects([]));
    return () => { live = false; };
  }, [id]);

  /**
   * The subjects the admin has ALREADY given this teacher elsewhere — the
   * (classe, matière, enseignant) affectations and the Planning séances
   * (feedback #454). Pre-filled into the Matière field on edit and shown in
   * read mode when nothing was typed, so the admin does not re-enter them.
   */
  const assignedSubjects = useMemo(() => {
    const names = [...(affectations ?? []).map((a) => a.courseName ?? ''), ...seanceSubjects]
      .map((n) => n.trim())
      .filter((n) => n && !/^non sp[ée]cifi[ée]e$/i.test(n));
    return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [affectations, seanceSubjects]);
  /** Stored subjects ∪ assigned ones — what the teacher actually teaches. */
  const effectiveSubjects = useMemo(() => {
    const stored = splitSubjects(teacher?.subject ?? '');
    return [...stored, ...assignedSubjects.filter((a) => !stored.includes(a))];
  }, [teacher?.subject, assignedSubjects]);

  // Load the active tab's payload once (and the courses tab re-loads when the
  // selected academic year changes).
  useEffect(() => {
    if (tab === 'timetable' && academicYearId) {
      const today = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const iso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
      apiPlanningWeek(iso, { academicYearId, professeurId: id })
        .then(setTimetable)
        .catch(() => setTimetable(null));
    } else if (tab === 'courses') {
      apiListCourses({ academicYearId })
        .then(setCourses)
        .catch(() => setCourses([]));
    } else if (tab === 'hours' && hours.summary === null && hours.sessions === null) {
      apiTeacherHoursSummary(id)
        .then((s) => setHours((p) => ({ ...p, summary: s })))
        .catch(() => undefined);
      apiListTeacherSessions({ teacherId: id })
        .then((s) => setHours((p) => ({ ...p, sessions: s })))
        .catch(() => setHours((p) => ({ ...p, sessions: [] })));
    }
  }, [tab, id, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const optionsFor = (key: string): Array<{ value: string; label: string }> => {
    if (key === 'title') return TEACHER_TITLES.map((x) => ({ value: x, label: x }));
    if (key === 'type') return TEACHER_TYPES.map((v) => ({ value: v, label: CONTRACT_LABEL[v] ? t(CONTRACT_LABEL[v]) : v }));
    return [];
  };

  const SECTIONS: Array<{ title: TranslationKey; fields: LabelledField[] }> = [
    {
      title: msg('Identity'),
      // Prénom beside Nom, then Titre beside Actif (feedback #430) — the old
      // order split the name across two rows with "Actif" next to "Nom".
      fields: [
        { key: 'first_name', label: msg('First name') },
        { key: 'last_name', label: msg('Last name') },
        { key: 'title', label: msg('teacher::Title'), kind: 'select', options: optionsFor('title') },
        { key: 'is_active', label: msg('Active'), kind: 'bool' },
      ],
    },
    {
      title: msg('Contact'),
      fields: [
        { key: 'email', label: msg('Email'), kind: 'email' },
        { key: 'email_pro', label: msg('Professional email'), kind: 'email' },
        { key: 'phone', label: msg('Phone'), kind: 'tel' },
      ],
    },
    {
      title: msg('Teaching'),
      fields: [
        { key: 'subject', label: msg('teacher::Subject') },
        { key: 'specialization', label: msg('Specialisation') },
        { key: 'qualification', label: msg('Qualification') },
        { key: 'type', label: msg('Contract type'), kind: 'select', options: optionsFor('type') },
      ],
    },
  ];

  /** A record value as the form's string representation. */
  function toFormValue(f: FieldDef, v: unknown): string {
    if (f.kind === 'date') return toDateInput(v);
    if (f.kind === 'bool') return v === true ? 'true' : v === false ? 'false' : '';
    if (v == null) return '';
    // Imported rows hold 'Permanent' where the options say 'permanent': match
    // the option ignoring case, or the select shows "#Permanent (unknown)".
    if (f.kind === 'select') {
      const hit = optionsFor(f.key).find((o) => o.value.toLowerCase() === String(v).trim().toLowerCase());
      if (hit) return hit.value;
    }
    return String(v);
  }

  /** The form's string back to the value the API expects. */
  function fromFormValue(f: FieldDef, s: string): unknown {
    if (f.kind === 'bool') return s === '' ? null : s === 'true';
    if (f.kind === 'number') return s === '' ? null : Number(s);
    return s;
  }

  /** Field access by key (TeacherDetail has no index signature). */
  const getVal = (t: TeacherDetail, key: string): unknown => (t as unknown as Record<string, unknown>)[key];

  /**
   * Subjects known from the programmes, each with the programme(s) it is taught
   * in as a hint (feedback #428). Two sources: the modules of every study plan
   * (each belongs to a programme — this is what makes the list non-empty on a
   * tenant whose courses carry no programme link) and courses linked to a
   * programme or module. Same name in several programmes = one entry.
   */
  const subjectOptions = useMemo(() => {
    const byName = new Map<string, Set<string>>();
    const add = (name: string | null | undefined, programme: string | null | undefined) => {
      const n = (name ?? '').trim();
      if (!n) return;
      const set = byName.get(n) ?? new Set<string>();
      if (programme) set.add(programme);
      byName.set(n, set);
    };
    for (const m of allModules ?? []) add(m.name, m.programName);
    for (const c of allCourses ?? []) if (c.program_id || c.module_id) add(c.name, c.program_name ?? c.module_name);
    return [...byName.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'fr'))
      .map(([name, progs]) => ({ id: name, label: name, hint: [...progs].slice(0, 2).join(' · ') + (progs.size > 2 ? ` +${progs.size - 2}` : '') || null }));
  }, [allCourses, allModules]);

  function startEdit() {
    if (!teacher) return;
    if (!allCourses) apiListCourses().then(setAllCourses).catch(() => setAllCourses([]));
    if (!allModules) apiListModules().then(setAllModules).catch(() => setAllModules([]));
    const next: Record<string, string> = {};
    for (const s of SECTIONS) for (const f of s.fields) next[f.key] = toFormValue(f, getVal(teacher, f.key));
    // Nearly half the teachers carry only the full name (feedback #430): offer
    // it split so Prénom/Nom are not blank. Nothing is written until the admin
    // saves, and the note below the fields offers a one-click swap.
    // Subjects already assigned (affectations + séances) arrive pre-selected;
    // saving stores them, removing a chip still works (feedback #454).
    next.subject = effectiveSubjects.join(SUBJECT_SEP);
    const guessed = !next.first_name && !next.last_name && !!teacher.name;
    if (guessed) {
      const split = splitFullName(teacher.name);
      next.first_name = split.first;
      next.last_name = split.last;
    }
    setNamesGuessed(guessed);
    setForm(next);
    setError(null);
    setEditing(true);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!teacher) return;
    setSaving(true);
    setError(null);
    try {
      const changed: Record<string, unknown> = {};
      for (const s of SECTIONS) {
        for (const f of s.fields) {
          const before = toFormValue(f, getVal(teacher, f.key));
          const after = form[f.key] ?? '';
          if (after !== before) changed[f.key] = fromFormValue(f, after);
        }
      }
      // A guessed split that only re-orders the full name keeps the name as written.
      if (namesGuessed && ('first_name' in changed || 'last_name' in changed)
        && sameWords(teacher.name, form.first_name ?? '', form.last_name ?? '')) {
        changed.name = teacher.name;
      }
      if (Object.keys(changed).length > 0) {
        setTeacher(await apiUpdateTeacher(teacher.id, changed));
      }
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** What a stored value looks like in read mode ('' means "no value → hide"). */
  function display(f: FieldDef, rec: TeacherDetail): string {
    // Subjects include the assigned ones even when none was typed (#454).
    if (f.key === 'subject') return effectiveSubjects.join(SUBJECT_SEP);
    const v = getVal(rec, f.key);
    if (v == null || v === '') return '';
    if (f.kind === 'bool') return v ? t('Yes') : t('No');
    if (f.kind === 'date') return toDateInput(v);
    if (f.kind === 'select') return optionsFor(f.key).find((o) => o.value.toLowerCase() === String(v).trim().toLowerCase())?.label ?? String(v);
    return String(v);
  }


  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }
  if (error && !teacher) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <BackLink />
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!teacher) return null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <BackLink />

      {/* Header card — same anatomy as the student record (#409): banner,
          initials, identity + status, actions, then the facts asked for most. */}
      <ProfileHeader
        avatar={<InitialsAvatar name={teacher.name} />}
        title={
          <>
                  {teacher.title ? <span className="font-medium text-surface-500">{teacher.title} </span> : null}
                  {teacher.name}
          </>
        }
        badges={
          <>
                <span
                  className={
                    'rounded-full px-2 py-0.5 text-xs font-semibold ' +
                    (teacher.is_active === false
                      ? 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300'
                      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300')
                  }
                >
                  {teacher.is_active === false ? t('Inactive') : t('Active')}
                </span>
                {teacher.type && (
                  <span className="rounded-full bg-surface-100 px-2 py-0.5 text-xs font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                    {CONTRACT_LABEL[teacher.type.toLowerCase()] ? t(CONTRACT_LABEL[teacher.type.toLowerCase()]) : teacher.type}
                  </span>
                )}
          </>
        }
        contact={
          <>
                <span className="inline-flex items-center gap-1"><Mail size={13} /> {teacher.email}</span>
                {teacher.phone && <span className="inline-flex items-center gap-1"><Phone size={13} /> {teacher.phone}</span>}
                <span className="text-surface-400">#{teacher.id}</span>
          </>
        }
        // The Edit and Save buttons carry distinct KEYS (feedback #453): without
        // them React reuses the clicked Edit <button> as the type="submit" Save
        // of the form it just rendered, so the same click submits that form —
        // onSave finds nothing changed and closes edit mode instantly.
        actions={
          <>
            {editing ? (
              <>
                <button
                  type="button"
                  className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                  onClick={() => { setEditing(false); setError(null); }}
                  disabled={saving}
                >
                  <X size={15} className="mr-1.5 inline" /> {t('Cancel')}
                </button>
                <button key="save" type="submit" form="teacher-edit-form" className="btn-primary" disabled={saving}>
                  {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
                  {saving ? t('Saving…') : t('Save changes')}
                </button>
              </>
            ) : (
              <>
                <ImpersonateButton email={teacher.email} kind="teacher" recordId={teacher.id} />
                {mayWrite && (
                  <button key="edit" type="button" className="btn-primary" onClick={startEdit}>
                    <Pencil size={15} className="mr-1.5" /> {t('Edit teacher')}
                  </button>
                )}
              </>
            )}
          </>
        }
        facts={
          <>
          <HeaderFact icon={Briefcase} label={t('Contract type')} value={teacher.type ? (CONTRACT_LABEL[teacher.type.toLowerCase()] ? t(CONTRACT_LABEL[teacher.type.toLowerCase()]) : teacher.type) : ''} />
          <HeaderFact icon={BookMarked} label={t('Subjects')} value={effectiveSubjects.length ? String(effectiveSubjects.length) : ''} />
          <HeaderFact icon={Users} label={t('Classes')} value={affectations && affectations.length ? String(new Set(affectations.map((a) => a.classId)).size) : ''} />
          <HeaderFact icon={GraduationCap} label={t('Qualification')} value={teacher.qualification ?? ''} />
          </>
        }
      />

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {!editing && (
        <ProfileTabs tabs={TABS.map((tb) => ({ ...tb, label: t(tb.label) }))} active={tab} onChange={setTab} />
      )}

      {editing ? (
        <form id="teacher-edit-form" onSubmit={onSave} className="space-y-6">
          {SECTIONS.map((section) => (
            <div key={section.title} className="card space-y-4">
              <SectionTitle title={section.title} />
              <div className="grid gap-4 sm:grid-cols-2">
                {section.fields.map((f) => (
                  <div key={f.key}>
                    <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t(f.label)}</label>
                    {f.key === 'subject' ? (
                      <SubjectMultiSelect
                        value={form[f.key] ?? ''}
                        options={subjectOptions}
                        suggestions={assignedSubjects}
                        onChange={(v) => setForm((p) => ({ ...p, [f.key]: v }))}
                      />
                    ) : (
                      <FieldInput def={f} value={form[f.key] ?? ''} onChange={(v) => setForm((p) => ({ ...p, [f.key]: v }))} />
                    )}
                  </div>
                ))}
              </div>
              {namesGuessed && section.fields.some((f) => f.key === 'first_name') && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                  <span>{t('First name and last name were taken from the full name — check them before saving.')}</span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-xs font-semibold hover:bg-amber-100 dark:border-amber-500/40 dark:bg-transparent dark:hover:bg-amber-500/20"
                    onClick={() => setForm((p) => ({ ...p, first_name: p.last_name ?? '', last_name: p.first_name ?? '' }))}
                  >
                    <ArrowLeftRight size={13} /> {t('Swap first and last name')}
                  </button>
                </div>
              )}
            </div>
          ))}
          {/* An ordinary row at the END of the form, not a floating bar over the
              fields (same rule as the student record, feedback #410). */}
          <div className="flex justify-end gap-2 border-t border-surface-200 pt-4 dark:border-surface-800">
            <button
              type="button"
              className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => { setEditing(false); setError(null); }}
              disabled={saving}
            >
              <X size={15} className="mr-1.5 inline" /> {t('Cancel')}
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
              {saving ? t('Saving…') : t('Save changes')}
            </button>
          </div>
        </form>
      ) : tab === 'info' ? (
        <div className="space-y-6">
          {SECTIONS.map((section) => {
            const filled = section.fields.filter((f) => display(f, teacher) !== '');
            if (filled.length === 0) return null; // an all-empty section is noise
            return (
              <div key={section.title} className="card space-y-4">
                <SectionTitle title={section.title} />
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  {filled.map((f) => (
                    <div key={f.key} className={f.key === 'subject' ? 'sm:col-span-2' : undefined}>
                      <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t(f.label)}</dt>
                      <dd className="mt-1 break-words text-sm text-surface-800 dark:text-surface-200">
                        {f.key === 'subject' ? (
                          <span className="flex flex-wrap gap-1.5">
                            {effectiveSubjects.map((sub) => (
                              <span key={sub} className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                                {sub}
                              </span>
                            ))}
                          </span>
                        ) : (
                          display(f, teacher)
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}

          {/* From the (classe, matière, enseignant) affectations — where teaching
              is actually assigned. The old per-class teacher field is empty on a
              cohort tenant, which is why this card used to always say "none". */}
          <div className="card space-y-3">
            <SectionTitle title={msg('Classes taught')} />
            {affectations === null ? (
              <p className="flex items-center gap-2 text-sm text-surface-500"><Loader2 size={14} className="animate-spin" /> {t('Loading…')}</p>
            ) : affectations.length === 0 ? (
              <p className="text-sm text-surface-500">{t('No class is assigned to this teacher yet — assignments are made in Pédagogiques → Assignments.')}</p>
            ) : (
              <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                {[...affectations]
                  .sort((a, b) => (a.className ?? '').localeCompare(b.className ?? '') || (a.courseName ?? '').localeCompare(b.courseName ?? ''))
                  .map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <Users size={14} className="text-surface-400" /> {a.className ?? `#${a.classId}`}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-sm text-surface-600 dark:text-surface-300">
                        <BookOpen size={13} className="text-surface-400" /> {a.courseName ?? `#${a.courseId}`}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </div>
      ) : tab === 'timetable' ? (
        <TimetableTab timetable={timetable} teacherName={teacher.name} />
      ) : tab === 'courses' ? (
        <CoursesTab teacherId={teacher.id} teacherName={teacher.name} courses={courses} />
      ) : tab === 'files' ? (
        <TeacherFilesTab teacherId={teacher.id} mayWrite={mayWrite} />
      ) : (
        <HoursTab teacherId={teacher.id} teacherName={teacher.name} hours={hours} formatHours={(h) => formatNumber(h, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} />
      )}
    </div>
  );
}

/** This week's séances for the teacher, day by day (Planning is the source). */
function TimetableTab({ timetable, teacherName }: { timetable: PlanningWeek | null; teacherName: string }) {
  const { t, plural, formatDate } = useI18n();
  if (!timetable) {
    return (
      <div className="card flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading timetable…')}
      </div>
    );
  }
  const total = timetable.days.reduce((n, d) => n + d.occurrences.length, 0);
  const dm = (iso: string) => formatDate(iso.slice(0, 10), { day: '2-digit', month: '2-digit' });
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-2 px-4 py-3 text-sm text-surface-500">
        <CalendarDays size={15} className="text-surface-400" />
        <span>{teacherName} — {dm(timetable.weekStart)} – {dm(timetable.weekEnd)}</span>
        <span className="ml-auto">{plural(total, { one: '{count} session', other: '{count} sessions' })}</span>
      </div>
      {total === 0 ? (
        <div className="card py-10 text-center text-sm text-surface-500">
          {t('No session this week. Sessions are planned in Planning → Sessions.')}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {timetable.days.map((d) => (
            <div key={d.date} className="card p-3">
              <h3 className="mb-2 flex items-baseline justify-between text-xs font-semibold uppercase tracking-wide text-surface-500">
                {DAY_LABEL[d.dayOfWeek - 1] ? t(DAY_LABEL[d.dayOfWeek - 1]) : null} <span className="font-normal normal-case text-surface-400">{dm(d.date)}</span>
              </h3>
              {d.holiday ? (
                <p className="text-xs text-amber-700 dark:text-amber-300">{d.holiday.title}</p>
              ) : d.occurrences.length === 0 ? (
                <p className="text-xs text-surface-400">—</p>
              ) : (
                <ul className="space-y-1.5">
                  {[...d.occurrences]
                    .sort((a, b) => a.seance.startTime.localeCompare(b.seance.startTime))
                    .map((o) => (
                      <li
                        key={`${o.seance.id}-${o.date}`}
                        className={'rounded-lg bg-surface-50 px-2 py-1.5 text-xs dark:bg-surface-800/60 ' + (o.cancelled ? 'opacity-60 line-through' : '')}
                      >
                        <span className="font-mono font-medium text-brand-700 dark:text-brand-300">
                          {o.seance.startTime.slice(0, 5)}–{o.seance.endTime.slice(0, 5)}
                        </span>
                        <div className="mt-0.5 font-medium">{o.seance.matiereName ?? '—'}</div>
                        <div className="flex flex-wrap gap-x-2 text-surface-500">
                          <span className="inline-flex items-center gap-1"><Users size={10} /> {o.seance.classeName ?? '—'}</span>
                          {o.seance.salleName && <span className="inline-flex items-center gap-1"><DoorOpen size={10} /> {o.seance.salleName}</span>}
                        </div>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The courses this teacher is assigned to (year-scoped), linking to each detail page. */
function CoursesTab({
  teacherId,
  teacherName,
  courses,
}: {
  teacherId: string;
  teacherName: string;
  courses: Course[] | null;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  if (!courses) {
    return (
      <div className="card flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading courses…')}
      </div>
    );
  }
  const mine = courses.filter((c) => (c.teachers ?? []).some((x) => String(x.id) === String(teacherId)));
  return (
    <div className="card space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">
        {t('Courses taught by {name}', { name: teacherName })}
      </h2>
      {mine.length === 0 ? (
        <p className="text-sm text-surface-500">
          {t("No courses are assigned to this teacher. Assign one from a course's page.")}
        </p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {mine.map((c) => (
            <li key={c.id}>
              <button
                className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-surface-50 dark:hover:bg-surface-800/40"
                onClick={() => navigate(`/dashboard/courses/${c.id}`)}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <BookMarked size={14} className="text-surface-400" /> {c.name}
                </span>
                <span className="text-xs text-surface-500">
                  {c.code} · {t('{credits} credit(s)', { credits: c.credits ?? '' })}{c.program_id ? '' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Clocked hours + recent teaching sessions (from the teacher-sessions plugin). */
function HoursTab({
  teacherId,
  teacherName,
  hours,
  formatHours,
}: {
  teacherId: string;
  teacherName: string;
  hours: { summary: { totalHours: number; sessionCount: number } | null; sessions: TeacherSession[] | null };
  formatHours: (h: number) => string;
}) {
  const { t } = useI18n();
  if (!hours.summary || !hours.sessions) {
    return (
      <div className="card flex items-center justify-center gap-2 py-12 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading hours…')}
      </div>
    );
  }
  const statusStyle = (s: TeacherSession['status']): string => {
    switch (s) {
      case 'completed': return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
      case 'in-progress': return 'bg-navy-100 text-navy-700 dark:bg-navy-400/15 dark:text-navy-300';
      case 'cancelled': return 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300';
      default: return 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300';
    }
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="card flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <Clock size={18} />
          </span>
          <div>
            <div className="text-2xl font-bold">{formatHours(hours.summary.totalHours)}</div>
            <div className="text-xs text-surface-500">{t('Clocked hours')}</div>
          </div>
        </div>
        <div className="card flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <BookOpen size={18} />
          </span>
          <div>
            <div className="text-2xl font-bold">{hours.summary.sessionCount}</div>
            <div className="text-xs text-surface-500">{t('Completed sessions')}</div>
          </div>
        </div>
      </div>

      <div className="card space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">
          {t('Recent sessions — {name}', { name: teacherName })}
        </h2>
        {hours.sessions.length === 0 ? (
          <p className="text-sm text-surface-500">{t('No teaching sessions recorded yet.')}</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {hours.sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                <div>
                  <div className="text-sm font-medium">
                    {s.date}
                    {s.className ? ` · ${s.className}` : ''}
                  </div>
                  <div className="text-xs text-surface-500">
                    {s.plannedStart && s.plannedEnd ? `${s.plannedStart}–${s.plannedEnd}` : t('No planned time')}
                    {s.actualHours != null ? ` · ${s.actualHours} h` : ''}
                  </div>
                </div>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusStyle(s.status)}`}>
                  {SESSION_STATUS_LABEL[s.status] ? t(SESSION_STATUS_LABEL[s.status]) : s.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** `subject` is stored as one text column: the chosen subjects joined by this. */
const SUBJECT_SEP = '; ';
// "Non spécifiée" is an import placeholder (110 iTeam teachers), not a subject.
const PLACEHOLDER_SUBJECTS = new Set(['non spécifiée', 'non spécifié', 'non specifiee', 'non specifie']);
const splitSubjects = (s: string): string[] =>
  s.split(';').map((x) => x.trim()).filter((x) => x && !PLACEHOLDER_SUBJECTS.has(x.toLowerCase()));

/**
 * Multi-select over the subjects known from the programmes: chosen subjects as
 * removable chips + a SEARCHABLE "add one" picker (~300 subjects — a plain
 * `<select>` of that length is unusable). A stored value that is not in the
 * list (legacy free text) stays as a chip so saving never drops it.
 */
function SubjectMultiSelect({
  value,
  options,
  suggestions,
  onChange,
}: {
  value: string;
  options: PickerOption[];
  /** Subjects from the teacher's own affectations — one click to add (feedback #431). */
  suggestions: string[];
  onChange: (v: string) => void;
}) {
  const { t, plural } = useI18n();
  const chosen = splitSubjects(value);
  const remaining = options.filter((o) => !chosen.includes(o.id));
  const suggested = suggestions.filter((s) => !chosen.includes(s)).slice(0, 8);
  const commit = (list: string[]) => onChange(list.join(SUBJECT_SEP));
  return (
    <div className="space-y-2">
      {/* One field: the chosen subjects and the search box in a single frame
          under the one "Matière" label (the second label read as a second field). */}
      <div className="rounded-lg border border-surface-200 bg-white p-2 focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-500/20 dark:border-surface-700 dark:bg-surface-900">
        {chosen.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {chosen.map((s) => (
              <span
                key={s}
                className="inline-flex items-center gap-1 rounded-full bg-brand-100 py-1 pl-2.5 pr-1.5 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300"
              >
                {s}
                <button
                  type="button"
                  aria-label={t('Remove {name}', { name: s })}
                  className="grid h-4 w-4 place-items-center rounded-full hover:bg-brand-200 hover:text-red-600 dark:hover:bg-brand-500/30"
                  onClick={() => commit(chosen.filter((c) => c !== s))}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="mb-2 px-1 text-xs text-surface-400">{t('No subject yet — search below or pick a suggestion.')}</p>
        )}
        <EntityPicker
          label={t('Add a subject')}
          hideLabel
          options={remaining}
          value=""
          onChange={(id) => id && commit([...chosen, id])}
          placeholder={t('Search a subject or a programme…')}
          emptyText={options.length === 0 ? t('No subject in the study plans yet') : t('No matching subject')}
          allowClear={false}
        />
      </div>
      {suggested.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-surface-500">{t('From this teacher’s assignments:')}</span>
          {suggested.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => commit([...chosen, s])}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-brand-300 px-2.5 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:border-brand-500/40 dark:text-brand-300 dark:hover:bg-brand-500/10"
            >
              + {s}
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-surface-400">
        {chosen.length === 0 ? '' : plural(chosen.length, { one: '{count} subject selected', other: '{count} subjects selected' })}
      </p>
    </div>
  );
}

function FieldInput({ def, value, onChange }: { def: FieldDef; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  if (def.kind === 'bool') {
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        <option value="true">{t('Yes')}</option>
        <option value="false">{t('No')}</option>
      </select>
    );
  }
  if (def.kind === 'select') {
    const known = (def.options ?? []).some((o) => o.value === value);
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('None')}</option>
        {!known && value !== '' && <option value={value}>{t('#{value} (unknown)', { value })}</option>}
        {(def.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      className="field"
      type={def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : def.kind === 'email' ? 'email' : def.kind === 'tel' ? 'tel' : 'text'}
      step={def.kind === 'number' ? 'any' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function SectionTitle({ title }: { title: TranslationKey }) {
  const { t } = useI18n();
  return <ProfileSectionTitle title={t(title)} icon={SECTION_ICON[title] ?? Info} />;
}
