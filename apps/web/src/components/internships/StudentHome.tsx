import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Briefcase, CalendarDays, Loader2, MapPin, Plus } from 'lucide-react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  apiCreateApplication,
  apiPfeOverview,
  apiInternshipOverview,
  apiListApplications,
  apiListInternships,
  apiListOffers,
  apiListInternshipTypes,
  apiListStudents,
  apiMyInternshipPath,
  Application,
  Internship,
  InternshipOverview,
  InternshipStanding,
  InternshipType,
  Offer,
  ApplicationStatus,
} from '../../api';
import { Badge, type BadgeTone } from '../ui/Badge';
import { EmptyState, LoadingState } from '../ui/States';
import { Modal } from '../ui/Modal';
import { useToast } from '../../toast';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { InternshipDetail } from './InternshipDetail';
import { StudentRequestModal } from './StudentRequestModal';
import { PathRequestModal } from './PathRequestModal';
import { pathTypes, StudyPathGrid, yearText } from './StudyPath';
import { readAsBase64 } from './Modals';
import { STATUS_TONE, explainInternshipError, nextActionText, statusText, TERMINAL } from './labels';
import { PageHeading, StagesFrame } from './stages-ui';
import { StudentDossier, StudentJournal, StudentPfeForm, usePfeDossier } from './StudentSpace';
import { StudentClosing, StudentDashboard, StudentProgress, type StudentSection, StudentSupervision } from './StudentDashboard';
import { SpaceMenu, spacePath, type SpaceScreenProps } from './spaces';

/**
 * The student's space (or, read-only, a parent's view of their child's files),
 * one screen per entry of the space's server-filtered menu. With a live PFE file
 * it is the design's full space (journey, file, form, journal); otherwise the
 * file-specific screens are not offered and it is my internships + offers.
 * Plain words, no jargon: the point is that nobody has to guess the next step.
 */

/**
 * The space itself is two screens: the student's internships and the offers (feedback #662:
 * one simple list first). Every other entry belongs to ONE file and is offered once it is open.
 */
const TOP = new Set(['all', 'offers']);

export function StudentHome({ section, menu, readOnly = false }: SpaceScreenProps & { readOnly?: boolean }) {
  const { t } = useI18n();
  // The student's live PFE file (if any) opens the full space: journey, file, form, journal.
  const [pfeId, setPfeId] = useState<string | null | undefined>(readOnly ? null : undefined);
  useEffect(() => {
    if (readOnly) return;
    let gone = false;
    (async () => {
      try {
        const live = (await apiListInternships()).filter((r) => !TERMINAL.includes(r.status) && r.typeId).sort((a, b) => b.startDate.localeCompare(a.startDate)).slice(0, 6);
        for (const r of live) {
          const pfe = await apiPfeOverview(r.id).catch(() => null);
          if (pfe?.enabled) { if (!gone) setPfeId(r.id); return; }
        }
        if (!gone) setPfeId(null);
      } catch {
        if (!gone) setPfeId(null);
      }
    })();
    return () => { gone = true; };
  }, [readOnly]);

  if (readOnly) {
    return (
      <StagesFrame>
        <PageHeading title={t('Internships')} lede={t('Your child’s internships and what comes next.')} />
        <MyInternships readOnly />
      </StagesFrame>
    );
  }
  if (pfeId === undefined) return <StagesFrame><LoadingState /></StagesFrame>;
  if (pfeId) return <StudentPfeSpace internshipId={pfeId} section={section} menu={menu} />;
  const visible = menu.filter((e) => TOP.has(e.id));
  if (!visible.some((e) => e.id === section)) return visible[0] ? <Navigate to={spacePath('student', visible[0].id)} replace /> : null;
  return (
    <StagesFrame>
      <SpaceLayout menu={visible} section={section}>
        <PageHeading title={t('Internships')} lede={t('Your internships, what to do next, and the offers you can apply to.')} />
        {section === 'offers' ? <Opportunities onApplied={() => undefined} /> : <MyInternships readOnly={false} section={section} />}
      </SpaceLayout>
    </StagesFrame>
  );
}

/** The student space's frame: the same menu bar above the screen as every other Stages space (feedback #514). */
function SpaceLayout({ menu, section, children }: { menu: SpaceScreenProps['menu']; section: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <SpaceMenu space="student" menu={menu} current={section} />
      {children}
    </div>
  );
}

/** The design's student space for a PFE file; each section has its own address. */
function StudentPfeSpace({ internshipId, section, menu }: { internshipId: string; section: string; menu: SpaceScreenProps['menu'] }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const ids = new Set(menu.map((e) => e.id));
  const has = (s: StudentSection) => ids.has(s);
  const go = (next: StudentSection) => { if (has(next)) { navigate(spacePath('student', next)); window.scrollTo?.({ top: 0 }); } };
  const { dossier, error, reload } = usePfeDossier(internshipId);
  const changed = () => void reload();
  const screen = (() => {
    if (!dossier) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />;
    const props = { dossier, onChanged: changed, go, has };
    switch (section) {
      case 'dossier': return <StudentDossier dossier={dossier} onChanged={changed} />;
      case 'form': return <StudentPfeForm dossier={dossier} onChanged={changed} />;
      case 'journal': return <StudentJournal dossier={dossier} onChanged={changed} />;
      case 'supervision': return <StudentSupervision {...props} />;
      case 'progress': return <StudentProgress {...props} />;
      case 'closing': return <StudentClosing {...props} />;
      default: return <StudentDashboard {...props} />;
    }
  })();
  const top = menu.filter((e) => TOP.has(e.id));
  if (TOP.has(section)) {
    return (
      <StagesFrame>
        <SpaceLayout menu={top} section={section}>
          <PageHeading title={t('Internships')} lede={t('Your internships, what to do next, and the offers you can apply to.')} />
          {section === 'offers' ? <Opportunities onApplied={() => undefined} /> : <MyInternships readOnly={false} section={section} pfeId={internshipId} />}
        </SpaceLayout>
      </StagesFrame>
    );
  }
  // One file is open: its own screens, and one way back to the list.
  return (
    <StagesFrame>
      <div className="flex flex-col gap-6">
        {ids.has('all') && (
          <div>
            <button type="button" onClick={() => navigate(spacePath('student', 'all'))} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">
              <ArrowLeft size={15} aria-hidden /> {t('All my internships')}
            </button>
          </div>
        )}
        <SpaceMenu space="student" menu={menu.filter((e) => !TOP.has(e.id))} current={section} />
        {screen}
      </div>
    </StagesFrame>
  );
}

function MyInternships({ readOnly, section, pfeId }: { readOnly: boolean; section?: string; /** The file that has its own screens (PFE). */ pfeId?: string }) {
  const { t, formatDate } = useI18n();
  const navigate = useNavigate();
  const [list, setList] = useState<Internship[] | null>(null);
  const [overviews, setOverviews] = useState<Record<string, InternshipOverview>>({});
  const [error, setError] = useState<string | null>(null);
  // A student's file opens as a page of its own (/student/<section>/<id>); a parent, who has no space, keeps the modal.
  const [open, setModalOpen] = useState<string | null>(null);
  const setOpen = (id: string) => (section && !readOnly ? navigate(id === pfeId ? spacePath('student', 'overview') : spacePath('student', section, id)) : setModalOpen(id));
  const [declaring, setDeclaring] = useState(false);
  // The study path (types the school placed on a cycle/year) and where the student stands on it.
  const [path, setPath] = useState<{ types: InternshipType[]; standing: InternshipStanding } | null>(null);
  const [starting, setStarting] = useState<InternshipType | null>(null);
  useEffect(() => {
    if (readOnly) return;
    let gone = false;
    // Best-effort: without a path (none configured, records missing) the screen is the list, as before.
    Promise.all([apiListInternshipTypes(true), apiMyInternshipPath()])
      .then(([types, standing]) => { if (!gone) setPath({ types, standing }); })
      .catch(() => undefined);
    return () => { gone = true; };
  }, [readOnly]);

  const load = useCallback(async () => {
    try {
      const rows = await apiListInternships();
      setList(rows);
      // One overview per live internship (a student has a handful at most): it carries the next step and the checklist.
      const live = rows.filter((r) => !TERMINAL.includes(r.status)).slice(0, 6);
      const entries = await Promise.all(live.map((r) => apiInternshipOverview(r.id).then((o) => [r.id, o] as const).catch(() => null)));
      setOverviews(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, InternshipOverview]>));
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  if (list === null) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />;

  const onPath = path ? pathTypes(path.types, path.standing) : [];

  return (
    <>
      {!readOnly && path && onPath.length > 0 && (
        <section aria-labelledby="study-path-title" className="flex flex-col gap-2">
          <div>
            <h2 id="study-path-title" className="text-base font-bold">{t('My internship path')}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {path.standing.studyYear != null
                ? t('You are in {year}{cycle}: the internship in green is the one to do now.', {
                  year: yearText(t, path.standing.studyYear),
                  cycle: path.standing.cycle ? ` (${path.standing.cycle})` : '',
                })
                : t('Your year of study is not on file: ask the internship office to check your class.')}
            </p>
          </div>
          <StudyPathGrid types={path.types} standing={path.standing} files={list} onStart={setStarting} onOpen={setOpen} />
        </section>
      )}
      {!readOnly && (
        <div>
          <button type="button" onClick={() => setDeclaring(true)} className="btn-primary inline-flex items-center gap-2"><Plus size={16} /> {t('Declare an internship')}</button>
        </div>
      )}
      {list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-surface-300 bg-white dark:border-surface-700 dark:bg-surface-900">
          <EmptyState
            icon={<Briefcase size={26} />}
            title={t('No internship yet')}
            description={readOnly ? undefined : t('Found a company already? Declare your internship. Looking for one? Browse the opportunities.')}
            action={readOnly ? undefined : <button type="button" onClick={() => setDeclaring(true)} className="btn-primary">{t('Declare an internship')}</button>}
          />
        </div>
      ) : (
        <ul className="grid gap-4">
          {list.map((i) => {
            const ov = overviews[i.id];
            const next = ov ? nextActionText(t, ov.nextAction, formatDate) : null;
            const live = !TERMINAL.includes(i.status);
            return (
              <li key={i.id} className="rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                      <button type="button" onClick={() => setOpen(i.id)} className="text-left hover:underline focus-visible:underline">{i.company}</button>
                      <Badge tone={STATUS_TONE[i.status]}>{statusText(t, i.status)}</Badge>
                      {i.typeLabel && <Badge tone="neutral">{i.typeLabel}</Badge>}
                    </p>
                    <p className="text-sm text-surface-600 dark:text-surface-300">{i.subject}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-surface-500">
                      <span className="inline-flex items-center gap-1"><CalendarDays size={13} /> {formatDate(i.startDate)} → {formatDate(i.endDate)}</span>
                      {i.supervisorTeacherName && <span>{t('Academic supervisor')}: {i.supervisorTeacherName}</span>}
                    </p>
                  </div>
                  <button type="button" onClick={() => setOpen(i.id)} className="rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">{t('action::Open')}</button>
                </div>

                {live && next && (
                  <button type="button" onClick={() => setOpen(i.id)} className="mt-4 block w-full rounded-lg border border-brand-200 bg-brand-50/60 p-3 text-left hover:bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10 dark:hover:bg-brand-500/20">
                    <span className="block text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">{readOnly ? t('Where it stands') : t('What to do now')}</span>
                    <span className="block font-semibold">{next.title}</span>
                    <span className="block text-sm text-surface-600 dark:text-surface-300">{next.hint}</span>
                  </button>
                )}
                {i.evaluationGrade !== null && (
                  <p className="mt-3 text-sm"><span className="text-surface-500">{t('Final grade')}: </span><span className="font-semibold">{i.evaluationGrade} / 20</span></p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {open && <InternshipDetail internshipId={open} viewer={readOnly ? 'readonly' : 'student'} onClose={() => setModalOpen(null)} onChanged={() => void load()} />}
      {starting && (
        <PathRequestModal type={starting} onClose={() => setStarting(null)} onDone={() => void load()}
          onOpenJournal={(id) => { setStarting(null); navigate(spacePath('student', 'journal', id)); }} />
      )}
      {declaring && <StudentRequestModal onClose={() => setDeclaring(false)} onSaved={(created) => { setDeclaring(false); void load(); if (created) setOpen(created.id); }} />}
    </>
  );
}

// ---------------------------------------------------------------------------------------

const APPLICATION_LABEL: Record<ApplicationStatus, TranslationKey> = {
  submitted: msg('application::Submitted'),
  under_review: msg('Under review'),
  accepted: msg('application::Accepted'),
  rejected: msg('application::Rejected'),
  withdrawn: msg('application::Withdrawn'),
};
const APPLICATION_TONE: Record<ApplicationStatus, BadgeTone> = {
  submitted: 'info', under_review: 'warning', accepted: 'success', rejected: 'danger', withdrawn: 'neutral',
};

function Opportunities({ onApplied }: { onApplied: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [applyTo, setApplyTo] = useState<Offer | null>(null);

  const load = useCallback(async () => {
    try {
      const [o, a] = await Promise.all([apiListOffers('published'), apiListApplications()]);
      setOffers(o);
      setApps(a);
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  if (offers === null) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />;
  const appliedTo = new Map(apps.map((a) => [a.offerId, a]));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <section aria-label={t('Open offers')} className="grid gap-4 sm:grid-cols-2">
        {offers.length === 0 ? (
          <div className="sm:col-span-2 rounded-xl border border-dashed border-surface-300 bg-white dark:border-surface-700 dark:bg-surface-900"><EmptyState icon={<Briefcase size={26} />} title={t('No open offers right now')} description={t('New offers appear here as soon as companies publish them.')} /></div>
        ) : offers.map((o) => {
          const mine = appliedTo.get(o.id);
          const closed = !!o.deadline && o.deadline < today;
          return (
            <article key={o.id} className="flex flex-col gap-2 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
              <div>
                <h3 className="font-semibold">{o.title}</h3>
                <p className="text-sm text-surface-500">{o.companyName}</p>
              </div>
              {o.description && <p className="line-clamp-3 text-sm text-surface-600 dark:text-surface-300">{o.description}</p>}
              <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-surface-500">
                {o.location && <span className="inline-flex items-center gap-1"><MapPin size={12} /> {o.location}</span>}
                {o.duration && <span>{o.duration}</span>}
                {o.deadline && <span>{t('Apply before {date}', { date: formatDate(o.deadline) })}</span>}
              </p>
              {o.skills && <p className="text-xs text-surface-500">{o.skills}</p>}
              <div className="mt-auto pt-2">
                {mine ? <Badge tone={APPLICATION_TONE[mine.status]}>{t(APPLICATION_LABEL[mine.status])}</Badge>
                  : closed ? <Badge tone="neutral">{t('Deadline passed')}</Badge>
                    : <button type="button" onClick={() => setApplyTo(o)} className="btn-primary">{t('Apply')}</button>}
              </div>
            </article>
          );
        })}
      </section>
      {applyTo && <ApplyModal offer={applyTo} onClose={() => setApplyTo(null)} onDone={() => { setApplyTo(null); toast(t('Application sent'), 'success'); onApplied(); void load(); }} />}
    </>
  );
}

function ApplyModal({ offer, onClose, onDone }: { offer: Offer; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [motivation, setMotivation] = useState('');
  const [cv, setCv] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setSaving(true);
    setError(null);
    try {
      // A student's own record is the only one the list returns for them.
      const me = (await apiListStudents())[0];
      if (!me) throw new Error(t('Your student record could not be found.'));
      await apiCreateApplication({
        studentId: String(me.id),
        offerId: offer.id,
        motivation: motivation.trim() || undefined,
        ...(cv ? { cvFilename: cv.name, cvBase64: await readAsBase64(cv) } : {}),
      });
      onDone();
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      title={t('Apply: {title}', { title: offer.title })}
      description={offer.companyName ?? undefined}
      onSubmit={(e) => { e.preventDefault(); void send(); }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2">{saving && <Loader2 size={14} className="animate-spin" />}{t('Send my application')}</button>
        </>
      )}
    >
      <div className="space-y-4">
        <label className="block text-sm font-medium">
          {t('Why this offer? (optional)')}
          <textarea value={motivation} onChange={(e) => setMotivation(e.target.value)} rows={4} className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" />
        </label>
        <label className="block text-sm font-medium">
          {t('Your CV (optional)')}
          <input type="file" accept=".pdf" onChange={(e) => setCv(e.target.files?.[0] ?? null)} className="mt-1 block w-full text-sm" />
          <span className="mt-1 block text-xs font-normal text-surface-500">{t('PDF, 5 MB at most.')}</span>
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}
