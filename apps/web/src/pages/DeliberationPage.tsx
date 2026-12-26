import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Eye, FileText, Gavel, Loader2, Printer, RotateCcw, Save, Settings2, ShieldCheck } from 'lucide-react';
import {
  apiComputeDeliberation,
  apiGenerateTranscript,
  apiListGeneratedDocumentTemplates,
  GeneratedDocumentTemplateCatalogEntry,
  apiOpenClassDocumentsBundle,
  apiOpenDocumentPdf,
  apiListClasses,
  apiListDeliberations,
  apiModuleDebts,
  apiSaveDeliberation,
  apiSetPvStatus,
  ClassItem,
  Deliberation,
  DeliberationData,
  DeliberationStudentResult,
  DeliberationSession,
  DeliberationPdfKind,
  DeliberationYear,
  deliberationStatus,
  ModuleDebt,
  PV_STATUSES,
  PvStatus,
  Transcript,
} from '../api';
import { useBranding } from '../branding';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useToast } from '../toast';
import { TranscriptView } from './TranscriptsPage';
import { compareStudentNames, studentDisplayName } from '../utils/studentNames';
import { EmptyState } from '../components/ui/States';
import { PageTabs } from '../components/ui/Tabs';
import { Pager, usePaged } from '../components/ui/Pager';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { semesterLabel, studyYearLabel } from '../utils/studyYear';

/** The panel's printables, in the order the « Print all » bundle merges them (feedback #713). */
const PRINTABLES = [
  { kind: 'class-grade-sheet', label: msg('Print Grade Sheet') },
  { kind: 'deliberation-pv', label: msg('Print PV') },
  { kind: 'deliberation-emargement', label: msg('Print Émargement') },
  { kind: 'deliberation-laureat', label: msg('Print Lauréat') },
  { kind: 'deliberation-rattrapage', label: msg('Print Rattrapage') },
] as const;

const STATUS_LABEL: Record<PvStatus, TranslationKey> = {
  draft: msg('Draft'),
  submitted: msg('Submitted'),
  reviewed: msg('Reviewed'),
  validated: msg('Validated'),
  published: msg('Published'),
};
const STATUS_CLS: Record<PvStatus, string> = {
  draft: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  submitted: 'bg-navy-100 text-navy-700 dark:bg-navy-400/10 dark:text-navy-300',
  reviewed: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  validated: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  published: 'bg-violet-100 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
};

/**
 * Jury deliberation (Evaluations → Annual PVs) — pick a class,
 * compute per-student results (category averages × the program grade formula,
 * rattrapage replacing the exam component when better), then save the PV
 * snapshot and validate it. The Module debts tab lists students with a
 * per-module average below 10.
 */

const DECISION_CLS: Record<string, string> = {
  admis: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  rattrapage: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  ajourne: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  admis_credit: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  redoublant: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};
const DECISION_LABEL: Record<string, TranslationKey> = {
  admis: msg('decision::Passed'), rattrapage: msg('Retake'), ajourne: msg('decision::Failed'),
  admis_credit: msg('decision::Admitted with credit'), redoublant: msg('decision::Repeat year'),
};
/** The server's French mentions (contracts `DeliberationMention`); any other value shows as stored. */
const MENTION_LABEL: Record<string, TranslationKey> = {
  'Très Bien': msg('mention::Very good'), Bien: msg('mention::Good'), 'Assez Bien': msg('mention::Fairly good'), Passable: msg('mention::Pass'),
};

export function DeliberationPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<'deliberation' | 'debts'>('deliberation');
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Deliberation')}</h1>
        <p className="text-sm text-surface-500">{t('Jury results per class — averages, decisions, mentions and PV validation.')}</p>
      </div>
      <PageTabs
        label={t('Deliberation sections')}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'deliberation' as const, label: t('Jury deliberation'), icon: <Gavel size={16} /> },
          { key: 'debts' as const, label: t('Module debts'), icon: <AlertTriangle size={16} /> },
        ]}
      >
        {tab === 'deliberation' ? <JuryTab /> : <DebtsTab />}
      </PageTabs>
    </div>
  );
}

/** An average on /20 — red under 10, em dash when there is none. */
function Avg({ v, bold }: { v: number | null | undefined; bold?: boolean }) {
  if (v === null || v === undefined) return <span className="text-surface-300">—</span>;
  return <span className={`${bold ? 'font-bold' : ''} ${v < 10 ? 'text-red-600' : ''}`}>{v.toFixed(2)}</span>;
}

/** A student's line of the PV → that student's transcript (feedback #702). */
interface TranscriptShortcut {
  /** The student whose transcript is being generated, if any. */
  busy: string | null;
  open: (studentId: string) => void;
}

/** The PV's student cell: the name, and for staff the shortcut to that student's transcript. */
function StudentCell({ result, transcript }: { result: DeliberationStudentResult; transcript?: TranscriptShortcut }) {
  const { t } = useI18n();
  const name = result.studentName ?? result.studentId;
  if (!transcript) return <>{name}</>;
  return (
    <span className="flex items-center justify-between gap-2">
      <span>{name}</span>
      <button
        type="button"
        onClick={() => transcript.open(String(result.studentId))}
        disabled={transcript.busy !== null}
        title={t('Transcript')}
        aria-label={`${t('Transcript')} — ${name}`}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-surface-400 hover:bg-surface-100 hover:text-brand-600 disabled:opacity-50 dark:hover:bg-surface-800"
      >
        {transcript.busy === String(result.studentId) ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
      </button>
    </span>
  );
}

/**
 * The PV table broken down by semester → UE → module for one study year, both semesters side by
 * side as on the school's own PV (feedback #557): a UE header (coefficient · ECTS) over its modules
 * (coefficient · ECTS), each semester closed by its average, then the year's average — the one
 * the jury's decision is taken on. Averages are coefficient-weighted over the graded modules.
 */
function YearTable({ data, year, transcript }: { data: DeliberationData; year: DeliberationYear; transcript?: TranscriptShortcut }) {
  const { t } = useI18n();
  // One semester: its average IS the PV's average, so it is shown once (as the closing column).
  const single = year.semester !== undefined;
  const semesters = year.semesters
    .map((s) => ({ ...s, units: s.units.filter((u) => u.modules.length > 0) }))
    .filter((s) => s.units.length > 0);
  const num = (n: number) => String(Math.round(n * 100) / 100);
  const th = 'px-2 py-2 text-center align-bottom';
  const edge = 'border-l border-surface-200 dark:border-surface-700';
  return (
    <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
      <table className="w-full text-sm">
        <thead className="text-xs uppercase tracking-wide text-surface-400">
          <tr className="border-b border-surface-100 dark:border-surface-800">
            <th rowSpan={3} className="sticky left-0 z-10 bg-white px-4 py-3 text-left align-bottom dark:bg-surface-900">{t('Student')}</th>
            <th rowSpan={3} className={`${th} ${edge}`}>{t('Rank')}</th>
            {semesters.map((s) => (
              <th key={s.semester} colSpan={s.units.reduce((c, u) => c + u.modules.length + 1, 0) + (single ? 0 : 1)} className={`${edge} bg-brand-50 px-2 py-2 text-center normal-case dark:bg-brand-500/10`}>
                <span className="text-sm font-bold text-brand-700 dark:text-brand-300">{t('Semester {semester}', { semester: s.semester })}</span>
                <span className="ml-1 text-[11px] font-normal text-brand-600/80 dark:text-brand-300/80">· {num(s.credits)} ECTS</span>
              </th>
            ))}
            <th rowSpan={3} className={`${th} ${edge}`}>{single ? t('Average') : t('Overall average')}</th>
            <th rowSpan={3} className={`${th} text-left`}>{t('Decision')}</th>
            <th rowSpan={3} className={`${th} text-left`}>{t('Mention')}</th>
            {data.rules === 'ingenieur' ? (
              <th rowSpan={3} className={`${th} ${edge}`}>{t('Unvalidated credits')}</th>
            ) : (
              <>
                <th rowSpan={3} className={`${th} ${edge}`}>{t('Credits capitalized')}</th>
                <th rowSpan={3} className={th}>{t('Credits validated')}</th>
              </>
            )}
          </tr>
          <tr className="border-b border-surface-100 dark:border-surface-800">
            {semesters.flatMap((s) => [
              ...s.units.map((u, i) => (
                <th key={`${s.semester}-${u.name}`} colSpan={u.modules.length + 1} className={`${i === 0 ? edge : 'border-l border-surface-100 dark:border-surface-800'} px-2 py-2 text-center normal-case`}>
                  <span className="block font-semibold text-surface-600 dark:text-surface-300">{u.name}</span>
                  <span className="block text-[11px] font-normal">{t('coef. {value}', { value: num(u.coefficient) })} · {num(u.credits)} ECTS</span>
                </th>
              )),
              ...(single ? [] : [<th key={`${s.semester}-avg`} rowSpan={2} className={`${th} border-l border-surface-100 bg-surface-50 dark:border-surface-800 dark:bg-surface-800/50`}>{t('Semester {semester} avg', { semester: s.semester })}</th>]),
            ])}
          </tr>
          <tr className="border-b border-surface-200 dark:border-surface-800">
            {semesters.flatMap((s) => s.units.flatMap((u, ui) => [
              ...u.modules.map((m, i) => (
                <th key={m.moduleId} title={`${m.code} — ${m.name}`} className={`${th} max-w-[8rem] font-medium normal-case ${i === 0 ? (ui === 0 ? edge : 'border-l border-surface-100 dark:border-surface-800') : ''}`}>
                  <span className="block truncate">{m.name}</span>
                  <span className="block text-[11px] font-normal">{t('coef. {value}', { value: m.coefficient === null ? '—' : num(m.coefficient) })} · {num(m.credits)}</span>
                </th>
              )),
              <th key={`${s.semester}-${u.name}-avg`} className={`${th} bg-surface-50 dark:bg-surface-800/50`}>{t('UE avg')}</th>,
            ]))}
          </tr>
        </thead>
        <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
          {data.results.map((r) => (
            <tr key={r.studentId}>
              <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-4 py-2 font-medium dark:bg-surface-900"><StudentCell result={r} transcript={transcript} /></td>
              <td className={`${edge} px-2 py-2 text-center`}>{r.rank ?? '—'}</td>
              {semesters.flatMap((s) => {
                const mine = r.semesters?.find((x) => x.semester === s.semester);
                return [
                  ...s.units.flatMap((u, ui) => [
                    ...u.modules.map((m, i) => (
                      <td key={m.moduleId} className={`px-2 py-2 text-center ${i === 0 ? (ui === 0 ? edge : 'border-l border-surface-100 dark:border-surface-800') : ''}`}>
                        <Avg v={r.moduleAverages?.[m.moduleId]} />
                      </td>
                    )),
                    <td key={`${s.semester}-${u.name}-avg`} className="bg-surface-50 px-2 py-2 text-center font-semibold dark:bg-surface-800/50">
                      <Avg v={mine?.unitAverages[u.name]} bold />
                    </td>,
                  ]),
                  ...(single ? [] : [<td key={`${s.semester}-avg`} className="border-l border-surface-100 bg-surface-50 px-2 py-2 text-center dark:border-surface-800 dark:bg-surface-800/50"><Avg v={mine?.average} bold /></td>]),
                ];
              })}
              <td className={`${edge} px-2 py-2 text-center`}><Avg v={r.finalAverage} bold /></td>
              <td className="px-2 py-2">
                {r.decision ? (
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${DECISION_CLS[deliberationStatus(r.decision, r.failedResit) as string]}`}>{DECISION_LABEL[deliberationStatus(r.decision, r.failedResit) as string] ? t(DECISION_LABEL[deliberationStatus(r.decision, r.failedResit) as string]) : r.decision}</span>
                ) : (
                  <span className="text-xs text-surface-400">{t('no grades')}</span>
                )}
              </td>
              <td className="px-2 py-2 text-xs">{r.mention ? (MENTION_LABEL[r.mention] ? t(MENTION_LABEL[r.mention]) : r.mention) : '—'}</td>
              {data.rules === 'ingenieur' ? (
                <td className={`${edge} px-2 py-2 text-center`}>{r.creditsOwed ?? '—'}</td>
              ) : (
                <>
                  <td className={`${edge} px-2 py-2 text-center`}>{r.creditsCapitalized ?? '—'}</td>
                  <td className="px-2 py-2 text-center">{r.creditsValidated ?? '—'}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function JuryTab() {
  const { t, lang, formatDateTime } = useI18n();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [selected, setSelected] = useState('');
  const [rawData, setData] = useState<DeliberationData | null>(null);
  // The school's name order (Settings → Student names): the PV, live or saved, lists "Nom Prénom"
  // alphabetically — or first name first — exactly like Saisie des notes (feedback #562).
  const nameOrder = useBranding().branding?.studentNameOrder ?? 'last';
  const data = useMemo<DeliberationData | null>(() => {
    if (!rawData) return null;
    const named = (r: DeliberationStudentResult) => ({ name: r.studentName, first_name: r.firstName, last_name: r.lastName });
    return {
      ...rawData,
      results: [...rawData.results]
        .sort((a, b) => compareStudentNames(named(a), named(b), nameOrder))
        .map((r) => ({ ...r, studentName: studentDisplayName(named(r), nameOrder) })),
    };
  }, [rawData, nameOrder]);
  const [saved, setSaved] = useState<Deliberation[]>([]);
  // A saved PV opened in the results view (frozen snapshot, not the live marks); null = live results.
  const [viewing, setViewing] = useState<Deliberation | null>(null);
  const [session, setSession] = useState<DeliberationSession>('principale');
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState<DeliberationPdfKind | 'class-grade-sheet' | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Which model each printable uses, and where to change it (feedback #640). The
  // catalogue is Admin/Manager + documents (GET /documents/generated-templates),
  // so other callers just print, as before.
  const { user } = useAuth();
  const { hasFeature } = useSubscription();
  const seesTemplates = (user?.role === 'Admin' || user?.role === 'Manager') && hasFeature('documents');
  const [templates, setTemplates] = useState<GeneratedDocumentTemplateCatalogEntry[]>([]);

  // A student's transcript straight from their line of the PV (feedback #702): generated from the
  // current marks, like Transcripts → Generate, then shown in the same dialog (Print uses the
  // school's « Relevé de notes » template). Generating is staff work (POST /transcripts).
  const mayIssueTranscripts = useStaffWrite('transcripts');
  const toast = useToast();
  const [issuing, setIssuing] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  async function openTranscript(studentId: string) {
    setIssuing(studentId);
    try {
      setTranscript(await apiGenerateTranscript({ studentId }));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setIssuing(null);
    }
  }
  const transcriptShortcut: TranscriptShortcut | undefined = mayIssueTranscripts ? { busy: issuing, open: (id) => void openTranscript(id) } : undefined;

  useEffect(() => {
    apiListClasses().then(setClasses).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (seesTemplates) apiListGeneratedDocumentTemplates().then(setTemplates).catch(() => undefined);
  }, [seesTemplates]);
  /** Same order as the gateway: the kind's uploaded model, then a document type of that kind, else built-in. */
  const templateOf = (kind: string): string => {
    const entry = templates.find((e) => e.kind === kind);
    const name = entry?.template?.filename ?? entry?.legacyType?.templateFilename ?? entry?.legacyType?.name ?? null;
    return name ? t('Template: {name}', { name }) : t('Built-in layout');
  };

  /**
   * Open a jury printable. Errors are surfaced in the page's error line rather
   * than thrown away: the émargement legitimately refuses when the exam has no
   * seating plan yet, and "nothing happened" would leave the user stuck.
   */
  async function printDoc(kind: DeliberationPdfKind | 'class-grade-sheet') {
    if (!selected) return;
    setPrinting(kind);
    setError(null);
    try {
      // Jury outcome documents use the selected session.
      const jurySession = kind === 'deliberation-pv' || kind === 'deliberation-laureat' || kind === 'deliberation-rattrapage'
        ? { session: kind === 'deliberation-rattrapage' ? 'principale' : session }
        : {};
      const yearParams = kind === 'deliberation-pv'
        ? {
            ...jurySession,
            ...(data?.year ? { studyYear: String(data.year.studyYear) } : {}),
          }
        : jurySession;
      await apiOpenDocumentPdf(kind, { classId: selected, ...yearParams });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPrinting(null);
    }
  }

  /**
   * Every document of the panel in one PDF (feedback #713), with the same session and study year as
   * the single buttons. A document the server could not print (an émargement with no seating plan
   * yet…) is named afterwards with its reason, so the bundle is never mistaken for complete.
   */
  async function printAll() {
    if (!selected) return;
    setPrinting('all');
    setError(null);
    try {
      const skipped = await apiOpenClassDocumentsBundle({
        classId: selected,
        session,
        ...(data?.year ? { studyYear: String(data.year.studyYear) } : {}),
      });
      if (skipped.length) {
        const labels = skipped.map((x) => {
          const label = PRINTABLES.find((b) => b.kind === x.kind)?.label;
          return `${label ? t(label) : x.kind}${x.reason ? ` (${x.reason})` : ''}`;
        });
        setError(t('Not included in the bundle: {documents}', { documents: labels.join(' ; ') }));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPrinting(null);
    }
  }

  async function loadSaved(classId: string) {
    try {
      setSaved(await apiListDeliberations(classId));
    } catch {
      setSaved([]);
    }
  }

  async function compute(pick: { studyYear?: number; semester?: number; session?: DeliberationSession } = {}) {
    if (!selected) return;
    const nextSession = pick.session ?? session;
    setSession(nextSession);
    setBusy(true);
    setError(null);
    try {
      setData(await apiComputeDeliberation(selected, { ...pick, session: nextSession }));
      setViewing(null);
      await loadSaved(selected);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await apiSaveDeliberation(selected, { studyYear: data?.year?.studyYear, session });
      await loadSaved(selected);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function transition(d: Deliberation, next: PvStatus) {
    if (next === 'published' && !window.confirm(t('Publish this PV? Published results are the official, final record.'))) return;
    if (next === 'draft' && !window.confirm(t('Reset this PV to draft? Use this to correct a mistake before re-submitting it.'))) return;
    try {
      await apiSetPvStatus(d.id, next);
      await loadSaved(selected);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={selected}
          onChange={(e) => { setSelected(e.target.value); setData(null); setViewing(null); setSession('principale'); if (e.target.value) loadSaved(e.target.value); }}
          className="rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
        >
          <option value="">{t('Select a class…')}</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button onClick={() => compute({ session: 'principale' })} disabled={!selected || busy} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
          {busy && session === 'principale' ? <Loader2 size={14} className="animate-spin" /> : <Gavel size={14} />} {t('Compute Main Session PV')}
        </button>
        <button onClick={() => compute({ session: 'rattrapage' })} disabled={!selected || busy} className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {busy && session === 'rattrapage' ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} {t('Compute Resit Session')}
        </button>
        {data && !viewing && (
          <button onClick={save} disabled={busy} className="flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:opacity-50 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300">
            <Save size={14} /> {t('Save PV snapshot')}
          </button>
        )}
      </div>

      {/* Printables — the physical jury documents. Shown as soon as a class is
          picked (they render server-side from a fresh computation, so they do
          not depend on Compute having been pressed), but only for a class:
          every one of them is class-scoped. */}
      {selected && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-200 bg-surface-50 p-3 dark:border-surface-800 dark:bg-surface-900/50">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Documents to print')}</span>
          {PRINTABLES.map((b) => (
            <button
              key={b.kind}
              onClick={() => printDoc(b.kind)}
              disabled={printing !== null}
              title={seesTemplates ? templateOf(b.kind) : undefined}
              className="flex items-center gap-1.5 rounded-lg border border-surface-200 bg-white px-3 py-1.5 text-sm font-medium text-surface-700 hover:bg-surface-100 disabled:opacity-50 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 dark:hover:bg-surface-700"
            >
              {printing === b.kind ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />} {t(b.label)}
            </button>
          ))}
          <button
            onClick={printAll}
            disabled={printing !== null}
            title={t('Every document above in a single PDF')}
            className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {printing === 'all' ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />} {t('Print all')}
          </button>
          {seesTemplates && (
            <Link
              to="/dashboard/documents?tab=generated"
              className="ml-auto flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
              title={t('Each document prints from its model in Documents → Generated PDFs, or from the built-in layout when none is uploaded. Hover a button to see which one it uses.')}
            >
              <Settings2 size={13} /> {t('Configure templates')}
            </Link>
          )}
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {viewing && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span>{t('Showing saved PV #{id} — the figures frozen when it was saved, not the current marks.', { id: viewing.id })}</span>
          <button onClick={() => compute({ studyYear: viewing.data.year?.studyYear, session: viewing.data.session })} disabled={busy} className="font-semibold underline disabled:opacity-50">
            {t('Back to live results')}
          </button>
        </div>
      )}

      {data && (
        <>
          {/* Up to 7 cards (resit): fixed column counts squeezed them until labels and values overflowed
              (feedback #687), so cards keep a minimum width and wrap; values line up at the bottom. */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
            {[
              { label: msg('Students'), value: data.summary.total },
              // The resit PV lists only the main session's non-admitted students, so its "admis" are
              // resit admissions; the main-session admis are shown beside them (feedback #681).
              ...(data.summary.admisPrincipale !== undefined
                ? [
                    { label: msg('summary::Passed in the main session'), value: data.summary.admisPrincipale },
                    { label: msg('summary::Passed at the resit'), value: data.summary.admis },
                  ]
                : [{ label: msg('summary::Passed'), value: data.summary.admis }]),
              // Decisions are admis / ajourné since 2026-12-02 (an ajourné sits the resit); the 8–10
              // « rattrapage » band and the engineering resit's credit / repeat outcomes only show on a
              // PV saved under the older rules.
              ...(data.rules !== 'ingenieur' && data.summary.rattrapage > 0 ? [{ label: msg('Retake'), value: data.summary.rattrapage }] : []),
              ...(data.rules === 'ingenieur' && data.session === 'rattrapage' && data.summary.admisCredit !== undefined
                ? [
                    { label: msg('summary::Admitted with credit'), value: data.summary.admisCredit },
                    { label: msg('summary::Repeat year'), value: data.summary.redoublant ?? 0 },
                  ]
                : []),
              { label: msg('summary::Failed'), value: data.summary.ajourne },
              { label: msg('Class average'), value: data.summary.classAverage !== null ? `${data.summary.classAverage}/20` : '—' },
            ].map((c) => (
              <div key={c.label} className="flex min-w-0 flex-col justify-between gap-2 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
                <p className="break-words text-xs font-medium uppercase leading-snug tracking-wide text-surface-400">{t(c.label)}</p>
                <p className="whitespace-nowrap text-2xl font-bold">{c.value}</p>
              </div>
            ))}
          </div>

          {/* An empty jury run used to render an 8-column header with nothing
              under it, which reads as a broken page rather than "this class has
              no gradeable students yet". */}
          {data.results.length === 0 ? (
            <div className="card p-0">
              <EmptyState
                icon={<Gavel size={26} />}
                title={t('No results for this class')}
                description={t('No student in this class has enough grades recorded for the jury to compute an average.')}
              />
            </div>
          ) : data.year && data.year.semesters.some((s) => s.units.some((u) => u.modules.length > 0)) ? (
            <>
              <YearTable data={data} year={data.year} transcript={transcriptShortcut} />
              <p className="text-xs text-surface-400">
                {data.rules === 'ingenieur'
                  ? t('Engineering cycle: the student is admitted with an average of at least 10/20 and no UE below 8/20; otherwise the student is failed and sits the resit session. The same rule decides the resit session, where CC and DS marks are kept and the better exam mark of the two sessions counts.')
                  : t('The student is admitted with an average of at least 10/20; otherwise the student is failed and sits the resit session.')}
              </p>
              <p className="text-xs text-surface-400">
                {data.year.semester !== undefined
                  ? t('UE and semester averages are the graded modules’ averages weighted by their coefficient (a module without a coefficient counts once). The decision is taken on the semester average.')
                  : t('UE, semester and year averages are the graded modules’ averages weighted by their coefficient (a module without a coefficient counts once). The decision is taken on the year average.')}
              </p>
            </>
          ) : (
          <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-3">{t('Student')}</th>
                  <th className="px-4 py-3">{t('Rank')}</th>
                  <th className="px-4 py-3">{t('Formula')}</th>
                  <th className="px-4 py-3">CC</th>
                  <th className="px-4 py-3">{t('Exam')}</th>
                  <th className="px-4 py-3">{t('Retake')}</th>
                  <th className="px-4 py-3">{t('Final')}</th>
                  <th className="px-4 py-3">{t('Decision')}</th>
                  <th className="px-4 py-3">{t('Mention')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {data.results.map((r) => (
                  <tr key={r.studentId}>
                    <td className="px-4 py-3 font-medium"><StudentCell result={r} transcript={transcriptShortcut} /></td>
                    <td className="px-4 py-3 text-center">{r.rank ?? '—'}</td>
                    <td className="px-4 py-3 text-xs text-surface-400">{r.gradeFormula}</td>
                    <td className="px-4 py-3">{r.ccAverage ?? '—'}</td>
                    <td className="px-4 py-3">{r.examAverage ?? '—'}</td>
                    <td className="px-4 py-3">{r.rattrapageAverage ?? '—'}</td>
                    <td className="px-4 py-3 font-bold">{r.finalAverage !== null ? `${r.finalAverage}/20` : '—'}</td>
                    <td className="px-4 py-3">
                      {r.decision ? (
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${DECISION_CLS[deliberationStatus(r.decision, r.failedResit) as string]}`}>{DECISION_LABEL[deliberationStatus(r.decision, r.failedResit) as string] ? t(DECISION_LABEL[deliberationStatus(r.decision, r.failedResit) as string]) : r.decision}</span>
                      ) : (
                        <span className="text-xs text-surface-400">{t('no grades')}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">{r.mention ? (MENTION_LABEL[r.mention] ? t(MENTION_LABEL[r.mention]) : r.mention) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          {transcriptShortcut && data.results.length > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-surface-400">
              <FileText size={13} className="shrink-0" /> {t('The icon next to a student opens their transcript, generated from the current marks and ready to print.')}
            </p>
          )}
        </>
      )}
      {transcript && <TranscriptView transcript={transcript} onClose={() => setTranscript(null)} />}

      {saved.length > 0 && (
        <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
          <p className="mb-2 text-sm font-semibold">{t('Saved PVs for this class')}</p>
          <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
            {saved.map((d) => {
              const status = d.status ?? (d.pvValidated ? 'validated' : 'draft');
              const idx = PV_STATUSES.indexOf(status);
              const next = idx >= 0 && idx < PV_STATUSES.length - 1 ? PV_STATUSES[idx + 1] : null;
              return (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {t('PV #{id}', { id: d.id })}{d.data.year ? ` — ${d.data.year.semester !== undefined ? semesterLabel(d.data.year.studyYear, d.data.year.semester, lang) : studyYearLabel(d.data.year.studyYear, lang)}` : d.data.semester ? ` — ${semesterLabel(d.data.semester.studyYear, d.data.semester.semester, lang)}` : ''} — {formatDateTime(d.createdAt)} ·{' '}
                    {t('class average {value}', { value: d.data.summary.classAverage !== null ? `${d.data.summary.classAverage}/20` : '—' })}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => { setData(d.data); setViewing(d); setSession(d.data.session ?? 'principale'); setError(null); }}
                      className="flex items-center gap-1 rounded-lg border border-surface-200 px-3 py-1 text-xs font-semibold hover:bg-surface-100 dark:border-surface-700 dark:hover:bg-surface-800"
                    >
                      <Eye size={12} /> {t('View')}
                    </button>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[status]}`}>
                      {status === 'published' && <ShieldCheck size={12} className="mr-1 inline" />}
                      {STATUS_LABEL[status] ? t(STATUS_LABEL[status]) : status}
                    </span>
                    {status !== 'draft' && (
                      <button
                        onClick={() => transition(d, 'draft')}
                        title={t('Reset to draft')}
                        className="grid h-7 w-7 place-items-center rounded-lg text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                    {next && (
                      <button
                        onClick={() => transition(d, next)}
                        className="flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700"
                      >
                        {t(STATUS_LABEL[next])} <ArrowRight size={12} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function DebtsTab() {
  const { t } = useI18n();
  const [debts, setDebts] = useState<ModuleDebt[] | null>(null);
  const paged = usePaged(debts ?? []); // feedback #767
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiModuleDebts().then(setDebts).catch((e) => { setError((e as Error).message); setDebts([]); });
  }, []);
  return (
    <div className="flex flex-col gap-3">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {debts === null ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : debts.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">{t('No module debts — every computed module average is ≥ 10.')}</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('Student')}</th>
                <th className="px-4 py-3">{t('Module')}</th>
                <th className="px-4 py-3">{t('Average')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {paged.rows.map((d, i) => (
                <tr key={i}>
                  <td className="px-4 py-3 font-medium">{d.studentName ?? d.studentId}</td>
                  <td className="px-4 py-3">{d.moduleName ?? d.moduleId}</td>
                  <td className="px-4 py-3 font-bold text-red-600">{d.average}/20</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager paged={paged} />
      </div>
    </div>
  );
}
