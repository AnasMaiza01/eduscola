import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, Loader2, ShieldAlert, Sparkles, Upload, XCircle } from 'lucide-react';
import {
  apiApplyAssistedImport, apiCancelAssistedImport, apiGetAssistedImport, apiStartAssistedImport,
  AssistApplyResult, AssistEntity, AssistIssue, AssistJob, AssistRecord, AssistWarning,
} from '../api';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { translate } from '../i18n/runtime';

/**
 * AI-assisted import (feedback #626): the Admin drops a file in whatever shape
 * the school's old records are in; the server has a language model read it and
 * answers with PROPOSED students and teachers. Nothing is written until the
 * Admin reviews the list, fixes what is flagged and confirms.
 *
 * The server is the judge of what may be imported (duplicates, plan limits);
 * the flags shown here only decide what is ticked by default.
 */

const POLL_MS = 2500;
const PAGE = 100;
const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;

const ENTITY_LABEL: Record<AssistEntity, TranslationKey> = { students: msg('Students'), teachers: msg('Teachers') };
const ISSUE_LABEL: Record<AssistIssue, TranslationKey> = {
  missing_name: msg('Name missing'),
  missing_email: msg('E-mail missing'),
  exists: msg('Already in the school'),
  duplicate_in_file: msg('Repeated in the file'),
  class_not_found: msg('Class not found'),
  class_ambiguous: msg('Several classes have this name'),
};
const ERROR_LABEL: Record<NonNullable<AssistJob['error']>, TranslationKey> = {
  cap_exceeded: msg("This school's monthly AI budget for data import is used up."),
  not_configured: msg('The AI service is not available on this server.'),
  ai_busy: msg('The AI service is too busy right now. Try again in a few minutes.'),
  ai_failed: msg('The AI could not read this file.'),
};

type Edits = Record<string, { name?: string; email?: string }>;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error(translate('Failed to read file')));
    reader.readAsDataURL(file);
  });
}

export function AssistedImport() {
  const { t, plural } = useI18n();
  const [job, setJob] = useState<AssistJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Edits>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<AssistEntity>('students');
  const [shown, setShown] = useState(PAGE);
  const [result, setResult] = useState<AssistApplyResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const name = (r: AssistRecord) => edits[r.key]?.name ?? r.fields.name ?? '';
  const email = (r: AssistRecord) => edits[r.key]?.email ?? r.fields.email ?? '';
  /** What still blocks a record, given what the Admin typed since the analysis. */
  const blockers = (r: AssistRecord): AssistIssue[] => {
    const out: AssistIssue[] = [];
    if (!name(r).trim()) out.push('missing_name');
    if (!EMAIL_RE.test(email(r).trim())) out.push('missing_email');
    // A duplicate found on the original e-mail says nothing about a corrected one: the server re-checks.
    const emailEdited = edits[r.key]?.email !== undefined && edits[r.key]?.email?.trim().toLowerCase() !== (r.fields.email ?? '');
    if (!emailEdited) for (const i of r.issues) if (i === 'exists' || i === 'duplicate_in_file') out.push(i);
    return out;
  };

  // Poll while the analysis runs. The job lives on the server: leaving the page does not stop it.
  const active = job !== null && job.status !== 'done' && job.status !== 'failed';
  const jobId = job?.id;
  useEffect(() => {
    if (!active || !jobId) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      apiGetAssistedImport(jobId)
        .then((next) => {
          if (stopped) return;
          setJob(next);
          if (next.status === 'done') {
            setSelected(new Set(next.records.filter((r) => !r.issues.some((i) => i !== 'class_not_found' && i !== 'class_ambiguous')).map((r) => r.key)));
            setTab(next.records.some((r) => r.entity === 'students') ? 'students' : 'teachers');
          }
        })
        .catch((e) => {
          if (stopped) return;
          setError((e as Error).message);
          setJob(null);
        });
    }, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [active, jobId]);

  async function onPickFile(file: File | null) {
    if (!file) return;
    setError(null);
    setResult(null);
    setEdits({});
    setShown(PAGE);
    if (file.size > 3 * 1024 * 1024) {
      setError(t('File too large (max 3MB)'));
      return;
    }
    setBusy(true);
    try {
      setJob(await apiStartAssistedImport(file.name, await readAsBase64(file)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    if (job) void apiCancelAssistedImport(job.id);
    setJob(null);
    setResult(null);
    setError(null);
    setEdits({});
    setSelected(new Set());
  }

  async function apply() {
    if (!job) return;
    const records = job.records
      .filter((r) => selected.has(r.key) && blockers(r).length === 0)
      .map((r) => ({ key: r.key, fields: { ...r.fields, name: name(r).trim(), email: email(r).trim() } }));
    if (!records.length) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiApplyAssistedImport(job.id, records);
      setResult(res);
      const next = await apiGetAssistedImport(job.id);
      setJob(next);
      setSelected(new Set());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const records = job?.status === 'done' ? job.records : [];
  const counts = useMemo(
    () => ({ students: records.filter((r) => r.entity === 'students').length, teachers: records.filter((r) => r.entity === 'teachers').length }),
    [records],
  );
  const inTab = records.filter((r) => r.entity === tab);
  const importable = records.filter((r) => selected.has(r.key) && blockers(r).length === 0).length;
  const needAttention = records.filter((r) => blockers(r).length > 0).length;
  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key); else next.add(key);
    setSelected(next);
  };
  const setEdit = (key: string, patch: { name?: string; email?: string }) => setEdits({ ...edits, [key]: { ...edits[key], ...patch } });
  const allTabSelected = inTab.length > 0 && inTab.every((r) => blockers(r).length > 0 || selected.has(r.key));
  const toggleAll = () => {
    const next = new Set(selected);
    for (const r of inTab) {
      if (allTabSelected) next.delete(r.key);
      else if (blockers(r).length === 0) next.add(r.key);
    }
    setSelected(next);
  };

  const warningText = (w: AssistWarning) =>
    w.code === 'sheet_not_recognised' ? t('Sheet “{sheet}”: no students or teachers recognised.', { sheet: w.sheet })
    : w.code === 'sheet_unreadable' ? t('Sheet “{sheet}” could not be analysed.', { sheet: w.sheet })
    : w.code === 'sheet_skipped' ? t('Sheet “{sheet}” was not read (too many sheets).', { sheet: w.sheet })
    : w.code === 'part_unreadable' ? t('Part {part} of the document could not be analysed.', { part: w.part })
    : t('Only the first 5,000 records are shown.');
  const sourceText = (r: AssistRecord) =>
    r.source.sheet !== undefined ? t('{sheet}, row {row}', { sheet: r.source.sheet, row: r.source.row ?? 0 }) : t('Part {part}', { part: r.source.part ?? 1 });

  const card = 'rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900';
  const input = 'w-full min-w-[9rem] rounded-lg border border-surface-200 px-2 py-1 text-sm dark:border-surface-700 dark:bg-surface-800';
  const primary = 'flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50';
  const ghost = 'rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800';

  return (
    <div className="flex flex-col gap-4">
      <div role="note" className="flex items-start gap-2 rounded-xl border border-navy-200 bg-navy-50 px-4 py-3 text-sm text-navy-900 dark:border-navy-400/30 dark:bg-navy-400/10 dark:text-navy-100">
        <ShieldAlert size={17} className="mt-0.5 shrink-0" aria-hidden />
        <p>{t('The content of the file is sent to the AI service so it can be read. Nothing is added to your school until you have reviewed the result and confirmed.')}</p>
      </div>

      {!job && (
        <div
          className="grid place-items-center rounded-xl border-2 border-dashed border-surface-300 bg-white p-10 dark:border-surface-700 dark:bg-surface-900"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void onPickFile(e.dataTransfer.files?.[0] ?? null);
          }}
        >
          <div className="flex flex-col items-center gap-2 text-center">
            <FileUp size={28} className="text-surface-400" aria-hidden />
            <p className="text-sm text-surface-500">{t('Drop an Excel, CSV, Word (.docx) or PDF file here — in any layout — or')}</p>
            <button onClick={() => fileRef.current?.click()} disabled={busy} className={primary}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} {t('Choose a file to analyse')}
            </button>
            <p className="text-xs text-surface-400">{t('Students and teachers are recognised. Scanned documents and photos cannot be read yet.')}</p>
            <input ref={fileRef} type="file" accept=".csv,.tsv,.xlsx,.xls,.docx,.pdf,.txt" hidden onChange={(e) => { void onPickFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {job && active && (
        <div className={`${card} flex flex-col gap-3`} aria-live="polite">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Loader2 size={16} className="animate-spin text-brand-600" aria-hidden />
            {job.waiting === 'capacity' ? t('Waiting for AI capacity…') : t('The AI is reading “{file}”…', { file: job.filename })}
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${Math.round((job.doneCalls / Math.max(1, job.totalCalls)) * 100)}%` }} />
          </div>
          <p className="text-xs text-surface-500">
            {t('Step {done} of {total}. The AI service accepts only a few requests per minute, so a long document can take several minutes. You can leave this page open.', { done: Math.min(job.doneCalls + 1, job.totalCalls), total: job.totalCalls })}
          </p>
          <div><button onClick={reset} className={ghost}>{t('Cancel')}</button></div>
        </div>
      )}

      {job?.status === 'failed' && (
        <div className={`${card} flex flex-col gap-3`}>
          <p className="flex items-center gap-2 text-sm font-semibold text-red-600"><XCircle size={16} aria-hidden /> {job.error ? t(ERROR_LABEL[job.error]) : t('The AI could not read this file.')}</p>
          <div><button onClick={reset} className={ghost}>{t('Try another file')}</button></div>
        </div>
      )}

      {result && (
        <div className={card}>
          <p className="flex items-center gap-2 text-sm font-semibold">
            {result.failed.length === 0 ? <CheckCircle2 size={16} className="text-emerald-600" aria-hidden /> : <AlertTriangle size={16} className="text-amber-600" aria-hidden />}
            {t('Import finished')}
          </p>
          <ul className="mt-2 list-inside list-disc text-sm text-surface-600 dark:text-surface-300">
            {result.created.students > 0 && <li>{plural(result.created.students, { one: '{count} student created', other: '{count} students created' })}</li>}
            {result.created.teachers > 0 && <li>{plural(result.created.teachers, { one: '{count} teacher created', other: '{count} teachers created' })}</li>}
            {result.created.parents > 0 && <li>{plural(result.created.parents, { one: '{count} parent created and linked', other: '{count} parents created and linked' })}</li>}
            {result.classAssigned > 0 && <li>{plural(result.classAssigned, { one: '{count} student placed in their class', other: '{count} students placed in their class' })}</li>}
            {result.created.students + result.created.teachers === 0 && <li>{t('Nothing was created.')}</li>}
          </ul>
          {result.failed.length > 0 && (
            <ul className="mt-2 max-h-48 list-inside list-disc overflow-y-auto text-xs text-red-600">
              {result.failed.map((f) => (
                <li key={f.key}><span translate="no">{f.name}</span> — {f.issue ? t(ISSUE_LABEL[f.issue]) : <span translate="no">{f.error}</span>}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {job?.status === 'done' && (
        <div className={`${card} flex flex-col gap-4`}>
          {job.warnings.length > 0 && (
            <ul className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              {job.warnings.map((w, i) => <li key={i}>{warningText(w)}</li>)}
            </ul>
          )}

          {records.length === 0 ? (
            <p className="text-sm text-surface-500">{result ? t('Every proposed record has been handled.') : t('No student or teacher was recognised in this file.')}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm">
                  {plural(records.length, { one: '{count} record found in “{file}”', other: '{count} records found in “{file}”' }, { file: job.filename })}
                  {needAttention > 0 && <span className="text-amber-600 dark:text-amber-400"> · {plural(needAttention, { one: '{count} needs your attention', other: '{count} need your attention' })}</span>}
                </p>
                <div className="ml-auto flex gap-1 rounded-lg bg-surface-100 p-1 dark:bg-surface-800" role="tablist">
                  {(['students', 'teachers'] as const).filter((e) => counts[e] > 0).map((e) => (
                    <button key={e} role="tab" aria-selected={tab === e} onClick={() => { setTab(e); setShown(PAGE); }}
                      className={`rounded-md px-3 py-1 text-sm font-medium ${tab === e ? 'bg-white shadow-sm dark:bg-surface-700' : 'text-surface-500'}`}>
                      {t(ENTITY_LABEL[e])} ({counts[e]})
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-xs text-surface-500">{t('Check each line. You can correct a name or type a missing e-mail here; lines that are still flagged are not imported.')}</p>

              <div className="overflow-x-auto rounded-lg border border-surface-100 dark:border-surface-800">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-surface-100 text-left text-xs text-surface-400 dark:border-surface-800">
                      <th className="px-3 py-2"><input type="checkbox" checked={allTabSelected} onChange={toggleAll} aria-label={t('Select all')} /></th>
                      <th className="px-3 py-2 font-medium">{t('Name')}</th>
                      <th className="px-3 py-2 font-medium">{t('Email')}</th>
                      <th className="px-3 py-2 font-medium">{t('Details')}</th>
                      <th className="px-3 py-2 font-medium">{t('Read from')}</th>
                      <th className="px-3 py-2 font-medium">{t('Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-50 dark:divide-surface-800/50">
                    {inTab.slice(0, shown).map((r) => {
                      const blocked = blockers(r);
                      const classIssue = r.issues.find((i) => i === 'class_not_found' || i === 'class_ambiguous');
                      const details = [r.fields.cin, r.fields.passport, r.fields.dateOfBirth, r.fields.phone1, r.fields.subject].filter(Boolean);
                      return (
                        <tr key={r.key} className={blocked.length ? 'bg-amber-50/40 dark:bg-amber-500/5' : undefined}>
                          <td className="px-3 py-1.5"><input type="checkbox" checked={selected.has(r.key) && blocked.length === 0} disabled={blocked.length > 0} onChange={() => toggle(r.key)} aria-label={t('Import this line')} /></td>
                          <td className="px-3 py-1.5"><input className={input} value={name(r)} onChange={(e) => setEdit(r.key, { name: e.target.value })} aria-label={t('Name')} /></td>
                          <td className="px-3 py-1.5"><input className={input} type="email" value={email(r)} onChange={(e) => setEdit(r.key, { email: e.target.value })} aria-label={t('Email')} /></td>
                          <td className="px-3 py-1.5 text-xs text-surface-500">
                            <span translate="no">{details.join(' · ')}</span>
                            {r.fields.className && (
                              <div className={classIssue ? 'text-amber-600 dark:text-amber-400' : undefined}>
                                {r.matchedClass
                                  ? t('Class: {name}', { name: r.matchedClass })
                                  : classIssue === 'class_ambiguous'
                                    ? t('Several classes are named “{name}” — imported without a class', { name: r.fields.className })
                                    : t('Class “{name}” not found — imported without a class', { name: r.fields.className })}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-xs text-surface-400">{sourceText(r)}</td>
                          <td className="px-3 py-1.5 text-xs">
                            {blocked.length === 0
                              ? <span className="font-medium text-emerald-600 dark:text-emerald-400">{t('Ready')}</span>
                              : <span className="font-medium text-amber-600 dark:text-amber-400">{blocked.map((i) => t(ISSUE_LABEL[i])).join(' · ')}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {inTab.length > shown && (
                <div><button onClick={() => setShown(shown + PAGE)} className={ghost}>{t('Show more ({shown} of {total})', { shown, total: inTab.length })}</button></div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button onClick={apply} disabled={busy || importable === 0} className={primary}>
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
                  {plural(importable, { one: 'Import {count} selected record', other: 'Import {count} selected records' })}
                </button>
                <button onClick={reset} disabled={busy} className={ghost}>{t('Discard and start over')}</button>
              </div>
            </>
          )}
          {records.length === 0 && <div><button onClick={reset} className={ghost}>{t('Analyse another file')}</button></div>}
        </div>
      )}
    </div>
  );
}
