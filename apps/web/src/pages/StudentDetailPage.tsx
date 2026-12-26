import { useEffect, useMemo, useRef, useState, ChangeEvent, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Loader2, Pencil, Save, X, Trash2, Archive, ArchiveRestore, AlertTriangle, Repeat, Download, Plus, ArrowRightLeft,
  Camera, Mail, Phone, GraduationCap, Users, CalendarDays, User, Contact, BookOpen, Globe, Wallet, Info,
  MessageSquare, FileText, ClipboardList, ArrowLeftRight, LucideIcon,
} from 'lucide-react';
import {
  apiGetStudent, apiUpdateStudent, apiDeleteStudent, apiListPrograms, apiListCohorts,
  StudentDetail, Program, Cohort,
  apiStudentRequests, apiCreateStudentRequest, apiUpdateStudentRequest,
  StudentRequest, StudentRequestType,
  apiPaymentsByStudent, apiPaymentSummary, apiCreatePayment, apiMarkPaymentPaid, apiDeletePayment,
  apiStudentBalance, apiGetScholarship, apiSetScholarship, apiDeleteScholarship,
  Payment, PaymentSummary, StudentBalance, Scholarship, PaymentFeeType, PAYMENT_FEE_TYPES,
  apiListStudentDocuments, apiUploadStudentDocument, apiDownloadStudentDocument, apiDeleteStudentDocument,
  StudentDocument, StudentDocumentCategory, STUDENT_DOCUMENT_CATEGORIES,
  apiListDocumentRequests, apiListDocumentTypes, apiRequestDocument, apiUpdateDocumentRequestStatus,
  apiGradesByStudent, weightedAverage, Grade,
  apiListAcademicYears, apiReenrollStudent,
  apiListClasses, apiAssignStudentsBatch, ClassItem,
  apiGetStudentPhoto, apiSetStudentPhoto, apiDeleteStudentPhoto,
} from '../api';
import { useSubscription } from '../subscription';
import { useAuth } from '../auth';
import { useToast } from '../toast';
import { ImpersonateButton } from '../components/ImpersonateButton';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { NATIONALITIES, canonicalNationality, nationalityWithFlag } from '../utils/nationalities';
import { splitFullName, sameWords } from '../utils/fullName';
import { formatDateFr, money } from '../utils/format';
import { LANGUAGE_LEVELS } from '../components/AddStudentModal';
import { ProfileHeader, HeaderFact, ProfileTabs, SectionTitle as ProfileSectionTitle } from '../components/ProfileLayout';
import { StudentAvatar } from '../components/StudentAvatar';
import { StudentStatusBadge } from '../components/StudentStatusBadge';
import { prepareStudentPhoto, STUDENT_PHOTO_ACCEPT } from '../utils/studentPhoto';

/**
 * The full record for one student — every column the students table holds.
 *
 * Reached by clicking a row on the Students page. The route is Admin/Manager
 * only (see StaffOnly in App.tsx) and so is GET /students/:id, because this
 * screen shows identity documents, home address, parent contacts and fees.
 *
 * The page is organised into tabs: the enrolment record (Informations), the
 * student's request history (Demandes), their payments (Paiements), their
 * files + document requests (Documents) and their grades (Notes). Read mode
 * renders only the fields that HAVE a value, so an imported record with 40
 * populated columns and a hand-created one with three both look deliberate.
 * Edit mode shows the whole form, since you cannot fill in a field that is
 * hidden for being empty.
 */

/** The kinds whose read-mode value is OUR wording ('Yes', 'Female'…); every other value is stored data. */
const TRANSLATED_KINDS = new Set<string>(['bool', 'gender', 'languageLevel', 'nationality']);

type Kind = 'text' | 'gender' | 'date' | 'number' | 'bool' | 'program' | 'cohort' | 'email' | 'nationality' | 'academicYear' | 'languageLevel';
interface FieldDef {
  key: keyof StudentDetail;
  label: TranslationKey;
  kind?: Kind;
  /** Still editable in the form, but not shown in the read-only profile. */
  hideInView?: boolean;
}
interface Section {
  title: TranslationKey;
  fields: FieldDef[];
}

/**
 * Field layout. `name` is intentionally absent: it is derived from
 * first_name + last_name by the plugin on save, so editing it here would let
 * the two drift apart.
 */
const SECTIONS: Section[] = [
  {
    title: msg('Identity'),
    fields: [
      { key: 'first_name', label: msg('First name') },
      { key: 'last_name', label: msg('Last name') },
      { key: 'gender', label: msg('Gender'), kind: 'gender' },
      { key: 'nationality', label: msg('Nationality'), kind: 'nationality' },
      { key: 'date_of_birth', label: msg('Date of birth'), kind: 'date' },
      { key: 'place_of_birth', label: msg('Place of birth') },
      { key: 'cin', label: msg('CIN') },
      { key: 'passport', label: msg('Passport') },
    ],
  },
  {
    title: msg('Contact'),
    fields: [
      { key: 'email', label: msg('Email'), kind: 'email' },
      { key: 'email_pro', label: msg('Professional email'), kind: 'email' },
      { key: 'phone1', label: msg('Phone') },
      { key: 'phone2', label: msg('Phone (alternate)') },
      { key: 'address', label: msg('Address') },
    ],
  },
  {
    title: msg('record::Enrolment'),
    fields: [
      { key: 'program_id', label: msg('Program'), kind: 'program' },
      { key: 'class_id', label: msg('Class'), kind: 'cohort' },
      { key: 'academic_year_id', label: msg('Academic year'), kind: 'academicYear' },
      { key: 'pre_registration_date', label: msg('Pre-registration date'), kind: 'date' },
      { key: 'is_definitive', label: msg('Definitive'), kind: 'bool', hideInView: true },
      { key: 'is_complete', label: msg('File complete'), kind: 'bool' },
      { key: 'is_scholarship', label: msg('Scholarship'), kind: 'bool' },
      { key: 'is_redoublant', label: msg('Repeating year'), kind: 'bool' },
      { key: 'has_professional_activity', label: msg('Professional activity'), kind: 'bool' },
    ],
  },
  {
    title: msg('International student'),
    fields: [
      { key: 'visa_type', label: msg('Visa type') },
      { key: 'visa_expiry', label: msg('Visa expiry'), kind: 'date' },
      { key: 'equivalence_assessment', label: msg('Equivalence assessment') },
      { key: 'language_proficiency', label: msg('French language proficiency'), kind: 'languageLevel' },
      { key: 'previous_student_id', label: msg('Previous enrolment (id)') },
    ],
  },
  {
    title: msg('Family'),
    fields: [
      { key: 'father_name', label: msg("Father's name") },
      { key: 'mother_name', label: msg("Mother's name") },
      { key: 'parent_phone', label: msg('Parent phone') },
      { key: 'parent_email', label: msg('Parent email'), kind: 'email' },
    ],
  },
  {
    title: msg('Prior education'),
    fields: [
      { key: 'bac_type', label: msg('Baccalaureate type') },
      { key: 'bac_year', label: msg('Baccalaureate year'), kind: 'number' },
      { key: 'bac_mention', label: msg('Mention') },
      { key: 'previous_school', label: msg('Previous institution') },
      { key: 'previous_diploma', label: msg('Diploma obtained') },
      { key: 'previous_diploma_year', label: msg('Year obtained'), kind: 'number' },
      { key: 'previous_level', label: msg('Previous level') },
    ],
  },
  // No "Fees" section (feedback #451): total_due/total_paid on the record are
  // frozen import figures the payments ledger never updates, so showing — let
  // alone editing — them beside the Paiements tab gave two disagreeing
  // balances. Money lives in Paiements / Finances.
];

/** `date` inputs need YYYY-MM-DD; Postgres dates arrive as full ISO timestamps. */
const toDateInput = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 10) : '');

/** Records hold 'M'/'F' (student form), 'male'/'female' (pre-enrolment) or imported labels; map them onto the two choices. */
function normalizeGender(v: unknown): 'M' | 'F' | '' {
  const s = String(v ?? '').trim().toLowerCase();
  if (['m', 'male', 'homme', 'masculin'].includes(s)) return 'M';
  if (['f', 'female', 'femme', 'féminin', 'feminin'].includes(s)) return 'F';
  return '';
}


const FEE_TYPE_LABEL: Record<PaymentFeeType, TranslationKey> = {
  tuition: msg('Tuition'),
  registration: msg('Registration'),
  examination: msg('Examination'),
  transport: msg('Transport'),
  lab: msg('Lab'),
  library: msg('Library'),
  other: msg('Other'),
};

const REQUEST_TYPE_LABEL: Record<StudentRequestType, TranslationKey> = {
  document: msg('Document'),
  change: msg('request::Change'),
  other: msg('Other'),
};

/** Upload categories of a student file; an unknown one shows as stored. */
const DOCUMENT_CATEGORY_LABEL: Record<string, TranslationKey> = {
  photo: msg('Photo'),
  cin: msg('CIN'),
  bac_certificate: msg('Baccalaureate certificate'),
  transcript: msg('Transcript'),
  certificate: msg('Certificate'),
  visa: msg('Visa'),
  other: msg('Other'),
};
const documentCategoryLabel = (c: string, t: (k: TranslationKey) => string) =>
  DOCUMENT_CATEGORY_LABEL[c] ? t(DOCUMENT_CATEGORY_LABEL[c]) : c.replace('_', ' ');

type Tab = 'info' | 'requests' | 'payments' | 'documents' | 'notes';

const TABS: Array<{ id: Tab; label: TranslationKey; icon: LucideIcon }> = [
  { id: 'info', label: msg('Information'), icon: Info },
  { id: 'requests', label: msg('Requests'), icon: MessageSquare },
  { id: 'payments', label: msg('Payments'), icon: Wallet },
  { id: 'documents', label: msg('Documents'), icon: FileText },
  { id: 'notes', label: msg('Grades'), icon: ClipboardList },
];

/** One icon per record section, so the long Informations tab can be scanned (feedback #409). */
const SECTION_ICON: Partial<Record<TranslationKey, LucideIcon>> = {
  Identity: User,
  Contact: Contact,
  'record::Enrolment': GraduationCap,
  'International student': Globe,
  Family: Users,
  'Prior education': BookOpen,
};

export function StudentDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { canWrite, hasFeature } = useSubscription();
  const mayWrite = canWrite('students');
  // Every call behind the Documents tab (student files, the type catalogue and
  // the request workflow) is a /documents route, and `documents` is an
  // enterprise feature — so the tab is hidden rather than shown and then 403ing.
  const { user } = useAuth();
  const toast = useToast();
  const { t, rich } = useI18n();
  const tabs = TABS.filter((tb) => tb.id !== 'documents' || hasFeature('documents')).map((tb) => ({ ...tb, label: t(tb.label) }));
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';

  // ?tab=notes (etc.) opens a section directly — the grades grid links here (#464).
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === initialTab) ? (initialTab as Tab) : 'info');
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [cohorts, setCohorts] = useState<Cohort[]>([]);
  // Real classes (the classes plugin) — a student's class may be one of these, not a cohort.
  const [realClasses, setRealClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  // Prénom/Nom were GUESSED from the full name (feedback #426/#427) — offer a swap.
  const [namesGuessed, setNamesGuessed] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Profile photo. Fetched separately from the record: the detail read already
  // carries it, but a legacy /uploads path has to be filtered out and only the
  // photo endpoint knows how — and this keeps the state in one place after an
  // upload or a removal, without re-reading the whole student.
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  // Only an Admin may change a photo (Manager is read-only on it), so a Manager
  // sees the face without a control that would 403.
  const mayEditPhoto = user?.role === 'Admin';

  // Re-enrol modal
  // "Changer de classe" — the student-centric door onto class membership.
  // It used to be a whole tab of its own under Scolarité; the action belongs
  // on the record it changes, next to Re-enrol.
  const [showClassMove, setShowClassMove] = useState(false);
  const [classOptions, setClassOptions] = useState<ClassItem[]>([]);
  const [classTarget, setClassTarget] = useState('');
  const [movingClass, setMovingClass] = useState(false);
  const [showEnroll, setShowEnroll] = useState(false);
  const [academicYears, setAcademicYears] = useState<Array<{ id: string; name: string }>>([]);
  const [enrollYear, setEnrollYear] = useState('');
  const [enrolling, setEnrolling] = useState(false);

  useEffect(() => {
    if (!confirmingDelete && !showEnroll) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [confirmingDelete, showEnroll]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetStudent(id)
      .then((s) => { if (live) setStudent(s); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    // Reference data is best-effort: without it the page still renders, just
    // with raw ids instead of names.
    apiListPrograms().then((p) => live && setPrograms(p)).catch(() => undefined);
    apiListCohorts().then((c) => live && setCohorts(c)).catch(() => undefined);
    apiListClasses().then((c) => live && setRealClasses(c)).catch(() => undefined);
    apiGetStudentPhoto(id).then((p) => live && setPhoto(p.photo)).catch(() => undefined);
    if (isStaff) {
      apiListAcademicYears()
        .then((y) => live && setAcademicYears(y.map((a) => ({ id: String(a.id), name: a.name }))))
        .catch(() => undefined);
    }
    return () => { live = false; };
  }, [id, isStaff]);

  const programName = useMemo(() => {
    const m = new Map(programs.map((p) => [String(p.id), `${p.code} — ${p.name}`]));
    return (pid: unknown) => (pid == null ? '' : m.get(String(pid)) ?? `#${pid}`);
  }, [programs]);

  const cohortName = useMemo(() => {
    const real = new Map(realClasses.map((c) => [String(c.id), c.name]));
    const m = new Map(cohorts.map((c) => [String(c.id), c.name]));
    return (cid: unknown) => (cid == null ? '' : real.get(String(cid)) ?? m.get(String(cid)) ?? `#${cid}`);
  }, [cohorts, realClasses]);

  // The edit form's class dropdown reads the SAME list as the Classes module — `GET /classes` for the
  // student's academic year, which is real classes or (cohort tenant) cohorts, year rules applied by the
  // server — not the cohorts table, which diverges from it as soon as a tenant has real classes.
  const [yearClasses, setYearClasses] = useState<ClassItem[]>([]);
  const formYear = form.academic_year_id ?? '';
  useEffect(() => {
    if (!editing) return;
    let live = true;
    apiListClasses(formYear || undefined).then((c) => live && setYearClasses(c)).catch(() => live && setYearClasses([]));
    return () => { live = false; };
  }, [editing, formYear]);
  const lookupClass = (cid: unknown): Cohort | undefined => {
    const hit = [...yearClasses, ...realClasses, ...cohorts].find((c) => String(c.id) === String(cid));
    return hit && { id: String(hit.id), name: hit.name, program_id: hit.program_id, academic_year_id: hit.academic_year_id };
  };
  const classChoices: Cohort[] = useMemo(() => {
    const list: Cohort[] = yearClasses.map((c) => ({ id: String(c.id), name: c.name, program_id: c.program_id, academic_year_id: c.academic_year_id }));
    const cur = form.class_id;
    // The stored class stays listed so an unrelated save can't clear it.
    if (cur && !list.some((c) => c.id === String(cur))) {
      const hit = [...realClasses, ...cohorts].find((c) => String(c.id) === String(cur));
      if (hit) list.push({ id: String(hit.id), name: hit.name, program_id: hit.program_id, academic_year_id: hit.academic_year_id });
    }
    return list;
  }, [yearClasses, realClasses, cohorts, form.class_id]);
  /** The filière of the class the student is in (feedback #488) — null when it has none / is unknown. */
  const classProgramName = useMemo(() => {
    const byId = new Map<string, string | null>();
    for (const c of cohorts) byId.set(String(c.id), c.program_id != null ? programs.find((p) => String(p.id) === String(c.program_id))?.name ?? null : null);
    for (const c of realClasses) byId.set(String(c.id), c.program_name ?? (c.program_id ? programs.find((p) => String(p.id) === String(c.program_id))?.name ?? null : null));
    return (cid: unknown) => (cid == null || cid === '' ? null : byId.get(String(cid)) ?? null);
  }, [cohorts, realClasses, programs]);

  const academicYearName = (yid: unknown) =>
    yid == null || yid === '' ? '' : academicYears.find((y) => y.id === String(yid))?.name ?? `#${yid}`;

  async function onPickPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // let the same file be re-picked after a failure
    if (!file) return;
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      // Resized in the browser (the server has no image library), then
      // re-validated server-side — see utils/studentPhoto.ts.
      const prepared = await prepareStudentPhoto(file);
      const saved = await apiSetStudentPhoto(id, prepared);
      setPhoto(saved.photo);
      toast(t('Photo updated.'), 'success');
    } catch (err) {
      setPhotoError((err as Error).message);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function onRemovePhoto() {
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      await apiDeleteStudentPhoto(id);
      setPhoto(null);
      toast(t('Photo removed.'), 'success');
    } catch (err) {
      setPhotoError((err as Error).message);
    } finally {
      setPhotoBusy(false);
    }
  }

  const [archiveBusy, setArchiveBusy] = useState(false);
  /** Archive = status dropped_out; restoring puts the student back to registered (as the Scolarité list does). */
  async function setArchived(archived: boolean) {
    if (!student) return;
    setArchiveBusy(true);
    setError(null);
    try {
      setStudent(await apiUpdateStudent(student.id, { status: archived ? 'dropped_out' : 'registered' }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setArchiveBusy(false);
    }
  }

  async function onDelete() {
    if (!student) return;
    setDeleting(true);
    setError(null);
    try {
      await apiDeleteStudent(student.id);
      // Back to the Scolarité Students tab (its tabs and filters), not the bare standalone list (feedback #566).
      navigate('/dashboard/scolarite?tab=students');
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  }

  /** Re-enrol: copies the personal record into another year; navigate to the copy. */
  /**
   * Change the student's class.
   *
   * Goes through `POST /students/assign-batch`, which routes to the single
   * membership write path (`applyMembership`): it writes the class roster AND
   * this record together, and REPORTS the class's own rules — a full class
   * comes back as an error here instead of being swallowed by the best-effort
   * mirror that the plain field-edit path uses.
   */
  async function onMoveClass() {
    if (!student || !classTarget) return;
    setMovingClass(true);
    setError(null);
    try {
      const res = await apiAssignStudentsBatch({ studentIds: [String(student.id)], classId: classTarget });
      if (res.succeeded === 0) throw new Error(res.results[0]?.error ?? t('Assignment failed'));
      setShowClassMove(false);
      setStudent(await apiGetStudent(String(student.id)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMovingClass(false);
    }
  }

  async function onReenroll() {
    if (!student || !enrollYear) return;
    setEnrolling(true);
    setError(null);
    try {
      const next = await apiReenrollStudent(student.id, enrollYear);
      setShowEnroll(false);
      navigate(`/dashboard/students/${next.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnrolling(false);
    }
  }

  function startEdit() {
    if (!student) return;
    const next: Record<string, string> = {};
    for (const section of SECTIONS) {
      for (const f of section.fields) {
        const v = student[f.key];
        next[f.key as string] =
          f.kind === 'date' ? toDateInput(v)
          : f.kind === 'bool' ? (v === true ? 'true' : v === false ? 'false' : '')
          : v == null ? '' : String(v);
      }
    }
    // Some records carry only the full `name` (older creation paths, feedback
    // #426). Offer it split so the fields are not blank; nothing is written
    // until the admin saves, and an "Inverser" button fixes a wrong guess.
    const guessed = !next.first_name && !next.last_name && !!student.name;
    if (guessed) {
      const split = splitFullName(String(student.name));
      next.first_name = split.first;
      next.last_name = split.last;
    }
    setNamesGuessed(guessed);
    setForm(next);
    setEditing(true);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!student) return;
    setSaving(true);
    setError(null);
    try {
      // Send only what actually changed — a PATCH of 40 unchanged fields would
      // stamp updated_at and overwrite anything edited elsewhere meanwhile.
      const changed: Record<string, unknown> = {};
      for (const section of SECTIONS) {
        for (const f of section.fields) {
          const key = f.key as string;
          const before =
            f.kind === 'date' ? toDateInput(student[f.key])
            : f.kind === 'bool' ? (student[f.key] === true ? 'true' : student[f.key] === false ? 'false' : '')
            : student[f.key] == null ? '' : String(student[f.key]);
          const after = form[key] ?? '';
          if (after === before) continue;
          changed[key] =
            f.kind === 'bool' ? (after === '' ? null : after === 'true')
            : f.kind === 'number' ? (after === '' ? null : Number(after))
            : after;
        }
      }
      if (Object.keys(changed).length === 0) {
        setEditing(false);
        return;
      }
      // A guessed split that only re-orders the full name keeps the name as written.
      if (namesGuessed && ('first_name' in changed || 'last_name' in changed) && student.name
        && sameWords(String(student.name), form.first_name ?? '', form.last_name ?? '')) {
        changed.name = student.name;
      }
      setStudent(await apiUpdateStudent(student.id, changed));
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function display(f: FieldDef, s: StudentDetail): string {
    const v = s[f.key];
    if (f.kind === 'academicYear') return academicYearName(v);
    if (v == null || v === '') return '';
    if (f.kind === 'bool') return v ? t('Yes') : t('No');
    if (f.kind === 'gender') {
      const g = normalizeGender(v);
      return g === 'M' ? t('Male') : g === 'F' ? t('Female') : String(v);
    }
    if (f.kind === 'nationality') return nationalityWithFlag(canonicalNationality(String(v)) ?? String(v));
    if (f.kind === 'languageLevel') {
      const level = LANGUAGE_LEVELS.find((l) => l.value === v);
      return level ? t(level.label) : String(v);
    }
    if (f.kind === 'date') return formatDateFr(toDateInput(v));
    if (f.kind === 'program') return (student?.class_id ? classProgramName(student.class_id) : null) ?? programName(v);
    if (f.kind === 'cohort') return cohortName(v);
    return String(v);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
      </div>
    );
  }

  if (error && !student) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <BackLink />
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!student) return null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <BackLink />

      {/* Record header (feedback #409): identity, the facts a registrar looks
          for first as chips, and the actions in one place. The photo control
          sits ON the avatar instead of dangling under it. While editing, Save
          and Cancel live here too, so they are reachable without scrolling to
          the bottom of a 40-field form. */}
      <ProfileHeader
        avatar={
          <>
              <StudentAvatar name={student.name} photo={photo} size="2xl" />
              {mayEditPhoto && (
                <>
                  <input ref={photoInput} type="file" accept={STUDENT_PHOTO_ACCEPT} className="hidden" onChange={onPickPhoto} />
                  <button
                    type="button"
                    className="absolute bottom-0 right-0 grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-brand-600 text-white shadow-md transition hover:bg-brand-700 disabled:opacity-60 dark:border-surface-900"
                    onClick={() => photoInput.current?.click()}
                    disabled={photoBusy}
                    title={photo ? t('Change photo') : t('Add a photo')}
                    aria-label={photo ? t('Change photo') : t('Add a photo')}
                  >
                    {photoBusy ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                  </button>
                </>
              )}
          </>
        }
        title={student.name}
        badges={
          <>
                <StudentStatusBadge status={student.status} />
                {student.is_redoublant && (
                  <span className="rounded-md bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">{t('Repeating student')}</span>
                )}
                {student.is_scholarship && (
                  <span className="rounded-md bg-navy-100 px-2 py-0.5 text-xs font-semibold text-navy-700 dark:bg-navy-400/15 dark:text-navy-300">{t('Scholarship')}</span>
                )}
          </>
        }
        contact={
          <>
                {student.email && (
                  <a href={`mailto:${student.email}`} className="inline-flex items-center gap-1.5 hover:text-brand-600">
                    <Mail size={14} /> {student.email}
                  </a>
                )}
                {student.phone1 && (
                  <span className="inline-flex items-center gap-1.5"><Phone size={14} /> {student.phone1}</span>
                )}
                <span className="text-surface-400">#{student.id}</span>
          </>
        }
        below={
          <>
              {photo && mayEditPhoto && !photoBusy && (
                <button className="mt-1 text-xs text-surface-500 hover:text-red-600 hover:underline" onClick={onRemovePhoto}>
                  {t('Remove photo')}
                </button>
              )}
              {photoError && <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">{photoError}</p>}
          </>
        }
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
                <button key="save" type="submit" form="student-edit-form" className="btn-primary" disabled={saving}>
                  {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
                  {saving ? t('Saving…') : t('Save changes')}
                </button>
              </>
            ) : (
              <>
                <ImpersonateButton email={student.email} kind="student" recordId={student.id} />
                {isStaff && mayWrite && (
                  <button
                    className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
                    onClick={() => { setEnrollYear(''); setShowEnroll(true); }}
                    title={t('Copy this student into another academic year')}
                  >
                    <Repeat size={15} className="mr-1.5" /> {t('Re-enrol')}
                  </button>
                )}
                {isStaff && mayWrite && (
                  <button
                    className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
                    onClick={() => {
                      setClassTarget(student.class_id ? String(student.class_id) : '');
                      setShowClassMove(true);
                      // `GET /classes` answers with real classes or, on a cohort
                      // tenant, the cohorts — whichever store membership actually
                      // uses here, so the list is always the assignable one.
                      // Only the classes of the student's academic year (feedback #563).
                      apiListClasses(student.academic_year_id != null ? String(student.academic_year_id) : undefined)
                        .then(setClassOptions).catch(() => setClassOptions([]));
                    }}
                    title={t('Assign this student to a class')}
                  >
                    <ArrowRightLeft size={15} className="mr-1.5" /> {t('Change class')}
                  </button>
                )}
                {mayWrite && (
                  <button key="edit" type="button" className="btn-primary" onClick={startEdit}>
                    <Pencil size={15} className="mr-1.5" /> {t('Edit student')}
                  </button>
                )}
                {/* Feedback #630: archiving is the everyday way to remove a student from the active list
                    (status dropped_out, reversible); a permanent delete is only offered once archived. */}
                {mayWrite && (
                  <button
                    className="grid h-10 w-10 place-items-center rounded-lg border border-amber-200 text-amber-600 hover:bg-amber-50 disabled:opacity-40 dark:border-amber-500/30 dark:text-amber-400 dark:hover:bg-amber-500/10"
                    onClick={() => void setArchived(student.status !== 'dropped_out')}
                    disabled={archiveBusy}
                    title={student.status === 'dropped_out' ? t('Restore to the active list') : t('Archive (dropped out)')}
                    aria-label={student.status === 'dropped_out' ? t('Restore to the active list') : t('Archive')}
                  >
                    {archiveBusy ? <Loader2 size={16} className="animate-spin" /> : student.status === 'dropped_out' ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                  </button>
                )}
                {mayWrite && student.status === 'dropped_out' && (
                  <button
                    className="grid h-10 w-10 place-items-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10"
                    onClick={() => setConfirmingDelete(true)}
                    title={t('Permanently delete this student')}
                    aria-label={t('Delete')}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </>
            )}
          </>
        }
        facts={
          <>
          <HeaderFact
            raw
            icon={GraduationCap}
            label={t('Program')}
            value={classProgramName(student.class_id) ?? (student.program_id ? programs.find((p) => String(p.id) === String(student.program_id))?.name ?? programName(student.program_id) : '')}
          />
          <HeaderFact raw icon={Users} label={t('Class')} value={student.class_id ? cohortName(student.class_id) || `#${student.class_id}` : ''} />
          {/* From the year's id — `year` holds a year NAME on some records and the
              level of study ("1", "2", "3") on others, so it cannot be shown as the year. */}
          <HeaderFact raw icon={CalendarDays} label={t('Academic year')} value={academicYearName(student.academic_year_id)} />
          {/* Not a balance: total_due/total_paid on the record are frozen import
              figures the payments ledger never updates, so a header "balance"
              would contradict the Paiements tab. */}
          <HeaderFact raw icon={Globe} label={t('Nationality')} value={student.nationality ? nationalityWithFlag(canonicalNationality(student.nationality) ?? student.nationality) : ''} />
          </>
        }
      />

      {confirmingDelete && createPortal(
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmingDelete(false);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <AlertTriangle size={18} className="text-red-500" /> {t('Delete student?')}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {student.email
                ? rich('This permanently removes <b>{name}</b> ({email}) and every record linked to them. This cannot be undone.', { b: (c) => <span className="font-medium">{c}</span>, name: student.name, email: student.email })
                : rich('This permanently removes <b>{name}</b> and every record linked to them. This cannot be undone.', { b: (c) => <span className="font-medium">{c}</span>, name: student.name })}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
              >
                {t('Cancel')}
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                onClick={onDelete}
                disabled={deleting}
              >
                {deleting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
                {deleting ? t('Deleting…') : t('Delete')}
              </button>
            </div>
          </div>
        </div>,
        modalHost(),
      )}

      {showClassMove && createPortal(
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowClassMove(false);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <ArrowRightLeft size={18} className="text-brand-600" /> {t('Change class')}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('Current class: <b>{class}</b>', {
                b: (c) => <span className="font-medium text-surface-800 dark:text-surface-100">{c}</span>,
                class: student.class_id ? cohortName(String(student.class_id)) || `#${student.class_id}` : t('class::none'),
              })}
            </p>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('New class')}
              </label>
              <select className="field" value={classTarget} onChange={(e) => setClassTarget(e.target.value)} required>
                <option value="">{t('Select a class…')}</option>
                {classOptions.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => setShowClassMove(false)}
                disabled={movingClass}
              >
                {t('Cancel')}
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                onClick={onMoveClass}
                disabled={movingClass || !classTarget || classTarget === String(student.class_id ?? '')}
              >
                {movingClass ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ArrowRightLeft size={16} className="mr-1.5" />}
                {movingClass ? t('Assigning…') : t('Assign')}
              </button>
            </div>
          </div>
        </div>,
        modalHost(),
      )}

      {showEnroll && createPortal(
        <div
          className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowEnroll(false);
          }}
        >
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Repeat size={18} className="text-brand-600" /> {t('Re-enrol {name}', { name: student.name })}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {t('Copies the personal record into the chosen academic year as a new enrolment (marked as repeating). The current record is untouched.')}
            </p>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Target academic year')}
              </label>
              <select className="field" value={enrollYear} onChange={(e) => setEnrollYear(e.target.value)} required>
                <option value="">{t('Select a year…')}</option>
                {academicYears.map((y) => (
                  <option key={y.id} value={y.id}>{y.name}</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => setShowEnroll(false)}
                disabled={enrolling}
              >
                {t('Cancel')}
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                onClick={onReenroll}
                disabled={enrolling || !enrollYear}
              >
                {enrolling ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Repeat size={16} className="mr-1.5" />}
                {enrolling ? t('Re-enrolling…') : t('Re-enrol')}
              </button>
            </div>
          </div>
        </div>,
        modalHost(),
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {!editing && (
        <ProfileTabs tabs={tabs} active={tab} onChange={setTab} />
      )}

      {editing ? (
        <form id="student-edit-form" onSubmit={onSave} className="space-y-6">
          {SECTIONS.map((section) => (
            <div key={section.title} className="card space-y-4">
              <SectionTitle title={section.title} />
              <div className="grid gap-4 sm:grid-cols-2">
                {section.fields.map((f) => (
                  <div key={String(f.key)}>
                    <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                      {t(f.label)}
                    </label>
                    <FieldInput
                      def={f}
                      value={form[f.key as string] ?? ''}
                      programs={programs}
                      cohorts={classChoices}
                      academicYears={academicYears}
                      programId={form.program_id ?? ''}
                      onChange={(v) =>
                        setForm((p) => {
                          const next = { ...p, [f.key as string]: v };
                          // A new programme drops a class that belongs to another one.
                          if (f.key === 'program_id' && next.class_id) {
                            const c = lookupClass(next.class_id);
                            if (c && c.program_id != null && String(c.program_id) !== String(v)) next.class_id = '';
                          }
                          // Likewise for a class that belongs to another academic year.
                          if (f.key === 'academic_year_id' && next.class_id && v) {
                            const c = lookupClass(next.class_id);
                            if (c && c.academic_year_id != null && String(c.academic_year_id) !== String(v)) next.class_id = '';
                          }
                          return next;
                        })
                      }
                    />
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

          {/* An ordinary row at the END of the form, not a floating bar
              (feedback #410): a bar pinned over the fields covered what was
              being edited and duplicated the header's buttons. Save/Cancel
              are in the header for the top of the form and here for the end. */}
          <div className="flex justify-end gap-2 border-t border-surface-200 pt-4 dark:border-surface-800">
            <button
              type="button"
              className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => { setEditing(false); setError(null); }}
              disabled={saving}
            >
              {t('Cancel')}
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={15} className="mr-1.5" />}
              {saving ? t('Saving…') : t('Save changes')}
            </button>
          </div>
        </form>
      ) : tab === 'info' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          {SECTIONS.map((section) => {
            const filled = section.fields.filter((f) => !f.hideInView && display(f, student) !== '');
            if (filled.length === 0) return null; // an all-empty section is noise
            return (
              <div key={section.title} className="card space-y-4">
                <SectionTitle title={section.title} />
                <dl className="grid gap-y-4">
                  {filled.map((f) => (
                    <div key={String(f.key)}>
                      <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t(f.label)}</dt>
                      {/* Stored data (names, places, dates…) is shown as written: the machine
                          translator once turned "Jouini" / "La Marsa" into Arabic (feedback #489).
                          Only the words WE produce (Yes/No, Male/Female) are translated. */}
                      <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200" {...(TRANSLATED_KINDS.has(f.kind ?? 'text') ? {} : { translate: 'no' as const })}>
                        {display(f, student)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
          {SECTIONS.every((s) => s.fields.every((f) => display(f, student) === '')) && (
            <div className="card py-10 text-center text-sm text-surface-500 lg:col-span-2">
              {t('This student record has no details beyond a name and email.')}
              {mayWrite && <> {t('Use “Edit student” to fill it in.')}</>}
            </div>
          )}
        </div>
      ) : tab === 'requests' ? (
        <RequestsTab studentId={student.id} staff={isStaff} />
      ) : tab === 'payments' ? (
        <PaymentsTab studentId={student.id} staff={isStaff} studentName={student.name} />
      ) : tab === 'documents' ? (
        <DocumentsTab studentId={student.id} staff={isStaff} />
      ) : (
        <NotesTab studentId={student.id} academicYearId={student.academic_year_id != null ? String(student.academic_year_id) : undefined} />
      )}
    </div>
  );

  function BackLink() {
    return (
      <button
        onClick={() => navigate('/dashboard/scolarite?tab=students')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {t('Back to students')}
      </button>
    );
  }
}

function SectionTitle({ title }: { title: TranslationKey }) {
  const { t } = useI18n();
  return <ProfileSectionTitle title={t(title)} icon={SECTION_ICON[title] ?? Info} />;
}

function RequestsTab({ studentId, staff }: { studentId: string; staff: boolean }) {
  const { t, formatDate } = useI18n();
  const [requests, setRequests] = useState<StudentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState<StudentRequestType>('document');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [acting, setActing] = useState<string | null>(null);

  const reload = () => {
    setLoading(true);
    setError(null);
    apiStudentRequests(studentId)
      .then(setRequests)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, [studentId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiCreateStudentRequest(studentId, type, message.trim() || undefined);
      setMessage('');
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function respond(r: StudentRequest, status: 'approved' | 'rejected') {
    setActing(r.id);
    setError(null);
    try {
      await apiUpdateStudentRequest(r.id, { status, adminResponse: responses[r.id]?.trim() || null });
      setResponses((p) => ({ ...p, [r.id]: '' }));
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActing(null);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="card space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('New request')}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Type')}</label>
            <select className="field" value={type} onChange={(e) => setType(e.target.value as StudentRequestType)}>
              {Object.entries(REQUEST_TYPE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{t(v)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Message')}</label>
            <input className="field" value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t('Why / what is needed…')} />
          </div>
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />} {t('Submit request')}
        </button>
      </form>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {requests.length === 0 ? (
        <div className="card py-10 text-center text-sm text-surface-500">{t('No requests yet.')}</div>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => (
            <div key={r.id} className="card space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-surface-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                  {REQUEST_TYPE_LABEL[r.type] ? t(REQUEST_TYPE_LABEL[r.type]) : r.type}
                </span>
                <StatusBadge status={r.status} />
                <span className="ml-auto text-xs text-surface-400">{formatDate(r.createdAt)}</span>
              </div>
              {r.message && <p className="text-sm text-surface-700 dark:text-surface-200">{r.message}</p>}
              {r.adminResponse && (
                <p className="rounded-lg bg-surface-50 px-3 py-2 text-sm text-surface-600 dark:bg-surface-800/60 dark:text-surface-300">
                  <span className="font-medium">{t('Answer:')}</span> {r.adminResponse}
                </p>
              )}
              {staff && r.status === 'pending' && (
                <div className="space-y-2 border-t border-surface-100 pt-3 dark:border-surface-800">
                  <input
                    className="field"
                    placeholder={t('Your answer (optional)')}
                    value={responses[r.id] ?? ''}
                    onChange={(e) => setResponses((p) => ({ ...p, [r.id]: e.target.value }))}
                  />
                  <div className="flex gap-2">
                    <button
                      className="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                      onClick={() => respond(r, 'approved')}
                      disabled={acting === r.id}
                    >
                      {acting === r.id ? <Loader2 size={14} className="mr-1 animate-spin" /> : null} {t('Approve')}
                    </button>
                    <button
                      className="inline-flex items-center rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-500/30 dark:hover:bg-red-500/10"
                      onClick={() => respond(r, 'rejected')}
                      disabled={acting === r.id}
                    >
                      {t('Reject')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ----------------------------------------------------------------- Payments --

function PaymentsTab({ studentId, staff, studentName }: { studentId: string; staff: boolean; studentName: string }) {
  const { t } = useI18n();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [balance, setBalance] = useState<StudentBalance | null>(null);
  const [scholarship, setScholarship] = useState<Scholarship | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [feeType, setFeeType] = useState<PaymentFeeType>('tuition');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [scholarshipAmount, setScholarshipAmount] = useState('');
  const [scholarshipDescription, setScholarshipDescription] = useState('');
  const [scholarshipBusy, setScholarshipBusy] = useState(false);

  const reload = () => {
    setLoading(true);
    setError(null);
    Promise.all([apiPaymentsByStudent(studentId), apiPaymentSummary(studentId), apiStudentBalance(studentId), apiGetScholarship(studentId)])
      .then(([p, s, b, sch]) => {
        setPayments(p);
        setSummary(s);
        setBalance(b);
        setScholarship(sch);
        setScholarshipAmount(sch ? String(sch.amount) : '');
        setScholarshipDescription(sch?.description ?? '');
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, [studentId]);

  async function saveScholarship(e: FormEvent) {
    e.preventDefault();
    setScholarshipBusy(true);
    setError(null);
    try {
      const value = Number(scholarshipAmount);
      if (!(value >= 0)) throw new Error(t('Scholarship amount must be 0 or more'));
      await apiSetScholarship({
        studentId,
        amount: value,
        description: scholarshipDescription.trim() || null,
      });
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setScholarshipBusy(false);
    }
  }

  async function clearScholarship() {
    setScholarshipBusy(true);
    setError(null);
    try {
      await apiDeleteScholarship(studentId);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setScholarshipBusy(false);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiCreatePayment({
        studentId,
        amount: Number(amount),
        dueDate,
        feeType,
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      setAmount(''); setDueDate(''); setFeeType('tuition'); setDescription('');
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function markPaid(p: Payment) {
    setActing(p.id);
    setError(null);
    try {
      await apiMarkPaymentPaid(p.id, 'paid');
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActing(null);
    }
  }

  async function remove(p: Payment) {
    setActing(p.id);
    setError(null);
    try {
      await apiDeletePayment(p.id);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActing(null);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }

  return (
    <div className="space-y-4">
      {summary && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="card"><p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Total due')}</p><p className="mt-1 text-xl font-semibold">{money(summary.totalDue)}</p></div>
          <div className="card"><p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Total paid')}</p><p className="mt-1 text-xl font-semibold text-emerald-600 dark:text-emerald-400">{money(summary.totalPaid)}</p></div>
          <div className="card"><p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Overdue')}</p><p className="mt-1 text-xl font-semibold text-red-600 dark:text-red-400">{summary.overdueCount}</p></div>
        </div>
      )}

      {balance && (
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Balance due (net of scholarship)')}</p>
          <p className="mt-1 text-xl font-semibold">
            {money(balance.balance)}
            {balance.scholarship > 0 && (
              <span className="ml-2 align-middle text-xs font-normal text-surface-400">
                {t('scholarship −{amount}', { amount: money(balance.scholarship) })}
              </span>
            )}
          </p>
        </div>
      )}

      {staff && (
        <form onSubmit={saveScholarship} className="card space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">
            {t('Scholarship')} {scholarship ? <span className="normal-case text-emerald-600 dark:text-emerald-400">{t('(active)')}</span> : null}
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Amount (DT)')}</label>
              <input className="field" type="number" min="0" step="any" value={scholarshipAmount} onChange={(e) => setScholarshipAmount(e.target.value)} required />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Description')}</label>
              <input className="field" value={scholarshipDescription} onChange={(e) => setScholarshipDescription(e.target.value)} placeholder={t('e.g. Merit scholarship, term 1')} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" className="btn-primary" disabled={scholarshipBusy}>
              {scholarshipBusy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />} {t('Save scholarship')}
            </button>
            {scholarship && (
              <button
                type="button"
                className="rounded-lg px-3 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50"
                onClick={clearScholarship}
                disabled={scholarshipBusy}
              >
                {t('Remove')}
              </button>
            )}
          </div>
          <p className="text-xs text-surface-400">{t('An amount of 0 clears the scholarship. The balance is total due minus scholarship, never below 0.')}</p>
        </form>
      )}

      {staff && (
        <form onSubmit={add} className="card space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Record a payment')}</h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Amount (DT)')}</label>
              <input className="field" type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Due date')}</label>
              <input className="field" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Fee type')}</label>
              <select className="field" value={feeType} onChange={(e) => setFeeType(e.target.value as PaymentFeeType)}>
                {PAYMENT_FEE_TYPES.map((f) => <option key={f} value={f}>{t(FEE_TYPE_LABEL[f])}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Description')}</label>
              <input className="field" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('Optional')} />
            </div>
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />} {t('Add payment')}
          </button>
        </form>
      )}

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {payments.length === 0 ? (
        <div className="card py-10 text-center text-sm text-surface-500">
          {t('No payments for {name} yet.', { name: studentName })}
        </div>
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Due')}</th>
                  <th className="px-4 py-3 font-medium">{t('Fee')}</th>
                  <th className="px-4 py-3 font-medium">{t('Description')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Amount')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  {staff && <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>}
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3">{p.dueDate}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{FEE_TYPE_LABEL[p.feeType] ? t(FEE_TYPE_LABEL[p.feeType]) : p.feeType}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.description || <span className="text-surface-300 dark:text-surface-600">—</span>}</td>
                    <td className="px-4 py-3 text-right font-medium">{money(p.amount)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={p.status === 'paid' ? 'approved' : p.status === 'partial' ? 'pending' : 'rejected'} />
                      {p.paymentDate && <span className="ml-1.5 text-xs text-surface-400">({p.paymentDate})</span>}
                    </td>
                    {staff && (
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {p.status !== 'paid' && (
                            <button
                              className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                              onClick={() => markPaid(p)}
                              disabled={acting === p.id}
                            >
                              {acting === p.id ? <Loader2 size={12} className="mr-1 inline animate-spin" /> : null} {t('Mark paid')}
                            </button>
                          )}
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                            onClick={() => remove(p)}
                            disabled={acting === p.id}
                            title={t('Delete payment')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Documents --

function DocumentsTab({ studentId, staff }: { studentId: string; staff: boolean }) {
  const { t, formatDate, formatNumber } = useI18n();
  const [files, setFiles] = useState<StudentDocument[]>([]);
  const [types, setTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [docRequests, setDocRequests] = useState<Array<{ id: string; typeName: string; status: string; createdAt: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<StudentDocumentCategory>('photo');
  const [docType, setDocType] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiListStudentDocuments(studentId),
      apiListDocumentTypes(),
      apiListDocumentRequests({ studentId }),
    ])
      .then(([f, ty, r]) => { setFiles(f); setTypes(ty); setDocRequests(r); })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, [studentId]);

  function fileToBase64(f: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(new Error(t('Could not read the file')));
      reader.readAsDataURL(f);
    });
  }

  async function upload(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const dataBase64 = await fileToBase64(file);
      await apiUploadStudentDocument(studentId, {
        category,
        originalName: file.name,
        mimeType: file.type || undefined,
        dataBase64,
      });
      setFile(null);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requestDoc(e: FormEvent) {
    e.preventDefault();
    if (!docType) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequestDocument({ studentId, typeId: docType });
      setDocType('');
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function advanceDoc(id: string, status: 'ready' | 'delivered' | 'rejected') {
    setError(null);
    try {
      await apiUpdateDocumentRequestStatus(id, status);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }

  return (
    <div className="space-y-4">
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {staff && (
        <form onSubmit={upload} className="card space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Upload a file')}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Category')}</label>
              <select className="field" value={category} onChange={(e) => setCategory(e.target.value as StudentDocumentCategory)}>
                {STUDENT_DOCUMENT_CATEGORIES.map((c) => <option key={c} value={c}>{documentCategoryLabel(c, t)}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('File (max 5 MB)')}</label>
              <input
                type="file"
                className="field"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                required
              />
            </div>
          </div>
          <button type="submit" className="btn-primary" disabled={busy || !file}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />} {t('Upload')}
          </button>
        </form>
      )}

      {files.length === 0 ? (
        <div className="card py-8 text-center text-sm text-surface-500">{t('No uploaded files.')}</div>
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
                  <th className="px-4 py-3 font-medium">{t('Category')}</th>
                  <th className="px-4 py-3 font-medium">{t('Size')}</th>
                  <th className="px-4 py-3 font-medium">{t('Uploaded')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {files.map((f) => (
                  <tr key={f.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium" translate="no">{f.originalName}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{documentCategoryLabel(f.category, t)}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t('{size} KB', { size: formatNumber(f.sizeBytes / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{formatDate(f.createdAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title={t('Download')}
                          onClick={() => { apiDownloadStudentDocument(f.id).catch((e) => setError((e as Error).message)); }}
                        >
                          <Download size={15} />
                        </button>
                        {staff && (
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                            title={t('Delete')}
                            onClick={async () => {
                              try { await apiDeleteStudentDocument(f.id); await reload(); }
                              catch (e) { setError((e as Error).message); }
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Document requests')}</h2>
        {docRequests.length === 0 ? (
          <p className="text-sm text-surface-500">{t('No document requests.')}</p>
        ) : (
          <div className="space-y-2">
            {docRequests.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-surface-100 px-3 py-2 text-sm dark:border-surface-800">
                <span className="font-medium" translate="no">{r.typeName}</span>
                <StatusBadge status={r.status === 'requested' ? 'pending' : r.status === 'ready' || r.status === 'delivered' ? 'approved' : 'rejected'} />
                <span className="text-xs text-surface-400">{formatDate(r.createdAt)}</span>
                {staff && r.status === 'requested' && (
                  <span className="ml-auto flex gap-1">
                    <button className="rounded bg-emerald-600 px-2 py-1 text-xs font-semibold text-white hover:bg-emerald-700" onClick={() => advanceDoc(r.id, 'ready')}>{t('Ready')}</button>
                    <button className="rounded border border-red-200 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10" onClick={() => advanceDoc(r.id, 'rejected')}>{t('Reject')}</button>
                  </span>
                )}
                {staff && r.status === 'ready' && (
                  <button className="ml-auto rounded bg-brand-600 px-2 py-1 text-xs font-semibold text-white hover:bg-brand-700" onClick={() => advanceDoc(r.id, 'delivered')}>{t('Delivered')}</button>
                )}
              </div>
            ))}
          </div>
        )}
        {staff && types.length > 0 && (
          <form onSubmit={requestDoc} className="flex flex-wrap items-end gap-2 border-t border-surface-100 pt-3 dark:border-surface-800">
            <div className="min-w-48 flex-1">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Request a document')}</label>
              <select className="field" value={docType} onChange={(e) => setDocType(e.target.value)}>
                <option value="">{t('Select a type…')}</option>
                {types.map((ty) => <option key={ty.id} value={ty.id}>{ty.name}</option>)}
              </select>
            </div>
            <button type="submit" className="btn-primary" disabled={busy || !docType}>{t('Request')}</button>
          </form>
        )}
      </div>
    </div>
  );
}

// --------------------------------------------------------------------- Notes --

/**
 * A student's grades as a TABLE (feedback #464): one row per SUBJECT, one
 * column per kind of mark (CC / TP / Examen / Rattrapage) listing every mark
 * with its test coefficient, then the subject average and who entered it. It
 * follows the header academic year and can be narrowed to a semester; the raw
 * list stays available underneath. The average is the coefficient-weighted
 * mean of the subject's marks — the same figure the grades grid shows — not
 * the deliberation formula (CC/EX weights), which is the jury's computation.
 */
const NOTE_COLUMNS: Array<{ key: string; label: TranslationKey; match: (c: string) => boolean }> = [
  { key: 'cc', label: msg('CC'), match: (c) => c === 'cc' || c === 'project' },
  { key: 'tp', label: msg('TP'), match: (c) => c === 'tp' },
  { key: 'exam', label: msg('Exam'), match: (c) => c === 'exam' },
  { key: 'rattrapage', label: msg('Rattrapage'), match: (c) => c === 'rattrapage' },
  { key: 'final', label: msg('PV mark'), match: (c) => c === 'final' },
];

function NotesTab({ studentId, academicYearId }: { studentId: string; academicYearId?: string }) {
  // The RECORD's own year, not the header's: a student row is one academic year
  // (re-enrolment copies it forward), so the header year would show an empty
  // table for every record of another year.
  const { t } = useI18n();
  const [grades, setGrades] = useState<Grade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [semester, setSemester] = useState<'' | 'S1' | 'S2'>('');
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGradesByStudent(studentId, academicYearId)
      .then((g) => { if (live) setGrades(g); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [studentId, academicYearId]);

  const shown = useMemo(() => (semester ? grades.filter((g) => (g.semester ?? '') === semester) : grades), [grades, semester]);
  const rows = useMemo(() => {
    const m = new Map<string, { name: string; grades: Grade[]; teachers: Set<string> }>();
    for (const g of shown) {
      const key = g.course_id ?? `class:${g.class_id}`;
      const row = m.get(key) ?? { name: g.course_name ?? g.class_name ?? '—', grades: [], teachers: new Set<string>() };
      row.grades.push(g);
      if (g.teacher_name) row.teachers.add(g.teacher_name);
      m.set(key, row);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [shown]);

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }

  const subjectAverages = rows.map((r) => weightedAverage(r.grades)).filter((v): v is number => v !== null);
  const overall = subjectAverages.length ? subjectAverages.reduce((a, b) => a + b, 0) / subjectAverages.length : null;
  const avgClass = (v: number | null) => (v === null ? 'text-surface-400' : v >= 10 ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400');

  return (
    <div className="space-y-4">
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid grid-cols-3 gap-3">
          <div className="card px-4 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Subjects')}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{rows.length}</p>
          </div>
          <div className="card px-4 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Marks')}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{shown.length}</p>
          </div>
          <div className="card px-4 py-3" title={t('Mean of the subject averages (indicative — the jury applies the programme formula).')}>
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Overall average')}</p>
            <p className={`mt-1 text-xl font-semibold tabular-nums ${avgClass(overall)}`}>{overall === null ? '—' : overall.toFixed(2)}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <select className="field h-9 w-auto" value={semester} onChange={(e) => setSemester(e.target.value as '' | 'S1' | 'S2')} aria-label={t('Semester')}>
            <option value="">{t('Both semesters')}</option>
            <option value="S1">S1</option>
            <option value="S2">S2</option>
          </select>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="card py-10 text-center text-sm text-surface-500">{t('No grades recorded for this academic year.')}</div>
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 bg-surface-50 text-left text-surface-500 dark:border-surface-800 dark:bg-surface-800/40">
                  <th className="px-4 py-3 font-medium">{t('Graded subject')}</th>
                  {NOTE_COLUMNS.map((c) => (
                    <th key={c.key} className="px-4 py-3 font-medium">{t(c.label)}</th>
                  ))}
                  <th className="whitespace-nowrap px-4 py-3 text-right font-medium">{t('Average')}</th>
                  <th className="whitespace-nowrap px-4 py-3 font-medium">{t('Entered by')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const avg = weightedAverage(r.grades);
                  return (
                    <tr key={r.name + r.grades[0]?.id} className="border-b border-surface-100 align-top last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-medium" translate="no">{r.name}</td>
                      {NOTE_COLUMNS.map((c) => {
                        const marks = r.grades.filter((g) => c.match(g.category));
                        return (
                          <td key={c.key} className="px-4 py-3">
                            {marks.length === 0 ? (
                              <span className="text-surface-300 dark:text-surface-600">—</span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {marks.map((g) => (
                                  <span
                                    key={g.id}
                                    className="rounded-md bg-surface-100 px-1.5 py-0.5 text-xs tabular-nums dark:bg-surface-800"
                                    title={`${g.type ?? ''} ${g.semester ?? ''} · ${g.date}${g.teacher_name ? ` · ${g.teacher_name}` : ''}`}
                                  >
                                    <span className="font-semibold">{g.value}</span>
                                    {g.coefficient !== 1 && <span className="text-surface-400"> ×{g.coefficient}</span>}
                                    {!semester && g.semester && <span className="text-surface-400"> {g.semester}</span>}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className={`px-4 py-3 text-right font-semibold tabular-nums ${avgClass(avg)}`}>{avg === null ? '—' : avg.toFixed(2)}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300" translate="no">{[...r.teachers].join(', ') || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {shown.length > 0 && (
        <div>
          <button type="button" className="text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400" onClick={() => setShowRaw((v) => !v)}>
            {showRaw ? t('Hide the detail of every mark') : t('Show the detail of every mark')}
          </button>
          {showRaw && (
            <div className="card mt-3 overflow-hidden p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                      <th className="px-4 py-3 font-medium">{t('Graded subject')}</th>
                      <th className="px-4 py-3 font-medium">{t('Type')}</th>
                      <th className="px-4 py-3 font-medium">{t('Semester')}</th>
                      <th className="px-4 py-3 text-right font-medium">{t('Test coefficient')}</th>
                      <th className="px-4 py-3 text-right font-medium">{t('Grade')}</th>
                      <th className="px-4 py-3 font-medium">{t('Entered by')}</th>
                      <th className="px-4 py-3 font-medium">{t('Date')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((g) => (
                      <tr key={g.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                        <td className="px-4 py-3 font-medium" translate="no">{g.course_name ?? g.class_name ?? '—'}</td>
                        <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{g.type ?? g.category}</td>
                        <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{g.semester ?? '—'}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-surface-600 dark:text-surface-300">{g.coefficient}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{g.value.toFixed(2)}</td>
                        <td className="px-4 py-3 text-surface-600 dark:text-surface-300" translate="no">{g.teacher_name ?? '—'}</td>
                        <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{g.date?.slice(0, 10)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const BADGE_LABEL: Record<'pending' | 'approved' | 'rejected', TranslationKey> = {
  pending: msg('Pending'),
  approved: msg('Approved'),
  rejected: msg('Rejected'),
};

function StatusBadge({ status }: { status: 'pending' | 'approved' | 'rejected' }) {
  const { t } = useI18n();
  const styles: Record<string, string> = {
    pending: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    approved: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    rejected: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  };
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${styles[status]}`}>
      {t(BADGE_LABEL[status])}
    </span>
  );
}

function FieldInput({
  def, value, programs, cohorts, academicYears, programId, onChange,
}: {
  def: FieldDef;
  value: string;
  programs: Program[];
  cohorts: Cohort[];
  academicYears: Array<{ id: string; name: string }>;
  /** Selected programme: the class list narrows to its classes. */
  programId: string;
  onChange: (v: string) => void;
}) {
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
  if (def.kind === 'gender') {
    // An unrecognised stored value stays selectable so saving another field
    // cannot silently clear it.
    const g = normalizeGender(value);
    return (
      <select className="field" value={g || value} onChange={(e) => onChange(e.target.value)}>
        {/* Blank only on a record that has none: a recorded sex cannot be erased (feedback #784). */}
        {value === '' && <option value="">—</option>}
        {!g && value !== '' && <option value={value}>{value}</option>}
        <option value="M">{t('Male')}</option>
        <option value="F">{t('Female')}</option>
      </select>
    );
  }
  if (def.kind === 'nationality') {
    // A stored spelling of a listed nationality ("TCHADIENNE", "Tunisie") shows
    // as that entry; the raw value is only replaced if the user picks one. A
    // value matching nothing stays selectable so saving another field cannot clear it.
    const canonical = canonicalNationality(value);
    const shown = canonical ?? value;
    return (
      <select className="field" value={shown} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {!canonical && value !== '' && <option value={value} translate="no">{value}</option>}
        {NATIONALITIES.map((n) => (
          <option key={n} value={n}>{nationalityWithFlag(n)}</option>
        ))}
      </select>
    );
  }
  if (def.kind === 'languageLevel') {
    // Older records hold free text ("B2 French"); keep an unlisted value
    // selectable so saving another field cannot clear it.
    const known = LANGUAGE_LEVELS.some((l) => l.value === value);
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {!known && value !== '' && <option value={value}>{value}</option>}
        {LANGUAGE_LEVELS.map((l) => (
          <option key={l.value} value={l.value}>{t(l.label)}</option>
        ))}
      </select>
    );
  }
  if (def.kind === 'academicYear') {
    // A stored year missing from the list stays selectable so an unrelated
    // save cannot clear it.
    const known = academicYears.some((y) => y.id === value);
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {!known && value !== '' && <option value={value}>#{value}</option>}
        {academicYears.map((y) => (
          <option key={y.id} value={y.id}>{y.name}</option>
        ))}
      </select>
    );
  }
  if (def.kind === 'program') {
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('None')}</option>
        {programs.map((p) => (
          <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
        ))}
      </select>
    );
  }
  if (def.kind === 'cohort') {
    // A record may point at a cohort missing from the list (soft-deleted and
    // filtered, or reference data that failed to load). Keep it selectable so
    // saving an unrelated field can't silently clear the class.
    // Only the selected programme's classes are offered; the class already
    // stored stays listed so an unrelated save can't clear it.
    // The academic-year narrowing (feedback #563) is done by the parent, which loads this list from
    // `GET /classes?academicYearId=` — the Classes module's own source.
    const offered = cohorts.filter((c) =>
      String(c.id) === value || !programId || String(c.program_id ?? '') === String(programId));
    const known = cohorts.some((c) => String(c.id) === value);
    return (
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('None')}</option>
        {!known && value !== '' && <option value={value}>{t('#{id} (unknown)', { id: value })}</option>}
        {offered.map((c) => (
          <option key={c.id} value={c.id}>{c.deleted_at ? t('{name} (archived)', { name: c.name }) : c.name}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      className="field"
      type={def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : def.kind === 'email' ? 'email' : 'text'}
      step={def.kind === 'number' ? 'any' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
