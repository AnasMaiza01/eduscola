import { useRef, useState } from 'react';
import { CheckCircle2, Download, FileUp, Library, Loader2, Sparkles, Table2, Upload, XCircle } from 'lucide-react';
import { apiAnalyzeImport, apiDownloadImportTemplate, apiExecuteImport, ImportAnalysis, ImportResult } from '../api';
import { useI18n, msg, renderRich, type TranslationKey } from '../i18n';
import { useSubscription } from '../subscription';
import { AssistedImport } from '../components/AssistedImport';
import { ImportArchive } from '../components/ImportArchive';

/** Pre-defined import types (§ Administration / Migration tab) — the entities the wizard knows how to map. */
const TEMPLATE_ENTITIES = ['students', 'teachers', 'courses', 'grades'];

/**
 * Labels for the import targets the gateway defines (import.controller.ts ENTITIES).
 * The ids stay the API's (and the template CSV headers); an id not listed here shows as sent.
 */
const ENTITY_LABEL: Record<string, TranslationKey> = {
  students: msg('Students'),
  teachers: msg('Teachers'),
  courses: msg('Courses'),
  programs: msg('Programs'),
  parents: msg('Parents'),
  grades: msg('Grades'),
};
const FIELD_LABEL: Record<string, TranslationKey> = {
  id: msg('Id'),
  name: msg('Name'),
  email: msg('Email'),
  programId: msg('Program'),
  code: msg('Code'),
  credits: msg('Credits'),
  durationYears: msg('Duration (years)'),
  phone: msg('Phone'),
  studentId: msg('Student'),
  classId: msg('Class'),
  value: msg('Grade'),
};

function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Bulk data import (/dashboard/import, Admin-only) — upload a CSV/XLSX file,
 * review the detected entity + column mapping (editable), then execute: rows
 * fan out to the owning plugin over the bus, with per-row failure reporting.
 */

export function ImportPage() {
  const { t, plural } = useI18n();
  const entityLabel = (e: string) => (ENTITY_LABEL[e] ? t(ENTITY_LABEL[e]) : e);
  const fieldLabel = (f: string) => (FIELD_LABEL[f] ? t(FIELD_LABEL[f]) : f);
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
  const [entityType, setEntityType] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'create' | 'upsert'>('create');
  const [upsertKey, setUpsertKey] = useState<'id' | 'email'>('email');
  const [templateBusy, setTemplateBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Two ways in: the column-mapping wizard for a clean sheet, or the AI for a file in any shape.
  const { hasFeature } = useSubscription();
  const assistedAvailable = hasFeature('ai-import');
  // The library stores its files in the documents module, so it follows that feature.
  const archiveAvailable = hasFeature('documents');
  const [way, setWay] = useState<'columns' | 'assisted' | 'archive'>('columns');
  const tabs = [
    ['columns', msg('Structured file'), Table2],
    ...(assistedAvailable ? [['assisted', msg('AI-assisted import'), Sparkles] as const] : []),
    ...(archiveAvailable ? [['archive', msg('Library'), Library] as const] : []),
  ] as const;

  async function onDownloadTemplate(entity: string) {
    setTemplateBusy(entity);
    try {
      const csv = await apiDownloadImportTemplate(entity);
      downloadCsv(`${entity}-template.csv`, csv);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTemplateBusy(null);
    }
  }

  function onPickFile(f: File | null) {
    if (!f) return;
    setError(null);
    setAnalysis(null);
    setResult(null);
    if (f.size > 3 * 1024 * 1024) {
      setError(t('File too large (max 3MB)'));
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = String(reader.result).split(',')[1] ?? '';
      setFile({ name: f.name, base64 });
      setBusy(true);
      try {
        const a = await apiAnalyzeImport(f.name, base64);
        setAnalysis(a);
        setEntityType(a.suggestion?.entityType ?? '');
        setMapping(a.suggestion?.mapping ?? {});
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(f);
  }

  function onEntityChange(next: string) {
    setEntityType(next);
    setMapping({});
    const hasEmail = analysis?.entities[next]?.some((f) => f.field === 'email') ?? false;
    if (!hasEmail) setUpsertKey('id');
    if (file && next) {
      apiAnalyzeImport(file.name, file.base64, next)
        .then((a) => setMapping(a.suggestion?.mapping ?? {}))
        .catch(() => undefined);
    }
  }

  async function execute() {
    if (!file || !entityType) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(
        await apiExecuteImport({
          filename: file.name,
          contentBase64: file.base64,
          entityType,
          mapping,
          mode,
          ...(mode === 'upsert' ? { upsertKey } : {}),
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fields = analysis && entityType ? (analysis.entities[entityType] ?? []) : [];
  const hasEmailField = fields.some((f) => f.field === 'email');
  const input = 'rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800';

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Data Import')}</h1>
        <p className="text-sm text-surface-500">
          {way === 'assisted'
            ? t('Upload a file in any layout: the AI reads it and proposes the students and teachers it finds, for you to check.')
            : way === 'archive'
              ? t('Keep the school’s documents here and download them again whenever you need them. Nothing is imported from these files.')
              : t('Upload a CSV or Excel file, review the column mapping, then import.')}
        </p>
      </div>

      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-2" role="tablist">
          {tabs.map(([key, label, Icon]) => (
            <button
              key={key}
              role="tab"
              aria-selected={way === key}
              onClick={() => setWay(key)}
              className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold ${way === key
                ? 'border-brand-600 bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                : 'border-surface-200 text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800'}`}
            >
              <Icon size={15} aria-hidden /> {t(label)}
            </button>
          ))}
        </div>
      )}

      {way === 'assisted' && <AssistedImport />}
      {way === 'archive' && <ImportArchive />}
      {way === 'columns' && <>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
        <span className="text-sm font-medium text-surface-600 dark:text-surface-300">{t('Templates:')}</span>
        {TEMPLATE_ENTITIES.map((e) => (
          <button
            key={e}
            onClick={() => onDownloadTemplate(e)}
            disabled={templateBusy === e}
            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
          >
            {templateBusy === e ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            {entityLabel(e)}
          </button>
        ))}
      </div>

      <div
        className="grid place-items-center rounded-xl border-2 border-dashed border-surface-300 bg-white p-10 dark:border-surface-700 dark:bg-surface-900"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onPickFile(e.dataTransfer.files?.[0] ?? null);
        }}
      >
        <div className="flex flex-col items-center gap-2 text-center">
          <FileUp size={28} className="text-surface-400" />
          <p className="text-sm text-surface-500">{file ? file.name : t('Drop a CSV/XLSX file here, or')}</p>
          <button onClick={() => fileRef.current?.click()} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            <Upload size={15} /> {t('Choose a file')}
          </button>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => onPickFile(e.target.files?.[0] ?? null)} />
        </div>
      </div>

      {busy && <div className="flex items-center gap-2 text-sm text-surface-400"><Loader2 size={16} className="animate-spin" /> {t('Working…')}</div>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {analysis && (
        <div className="flex flex-col gap-4 rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm">
              {renderRich(
                plural(analysis.rowCount, { one: '<b>{count}</b> row · columns: {columns}', other: '<b>{count}</b> rows · columns: {columns}' }, {
                  columns: analysis.headers.join(', '),
                }),
                { b: (c) => <span className="font-semibold">{c}</span> },
              )}
            </p>
            <label className="ml-auto flex items-center gap-2 text-sm font-medium">
              {t('Import as')}
              <select value={entityType} onChange={(e) => onEntityChange(e.target.value)} className={input}>
                <option value="">{t('Select entity…')}</option>
                {Object.keys(analysis.entities).map((e) => <option key={e} value={e}>{entityLabel(e)}</option>)}
              </select>
            </label>
          </div>

          {entityType && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map((f) => (
                <label key={f.field} className="text-sm font-medium">
                  {fieldLabel(f.field)} {f.required && <span className="text-red-500">*</span>}
                  <select
                    value={mapping[f.field] ?? ''}
                    onChange={(e) => setMapping({ ...mapping, [f.field]: e.target.value })}
                    className={`mt-1 block w-full ${input}`}
                  >
                    <option value="">{t('— not mapped —')}</option>
                    {analysis.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )}

          {analysis.sample.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-surface-100 dark:border-surface-800">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-surface-100 text-left text-surface-400 dark:border-surface-800">
                    {analysis.headers.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-50 dark:divide-surface-800/50">
                  {analysis.sample.map((row, i) => (
                    <tr key={i}>
                      {analysis.headers.map((h) => <td key={h} className="px-3 py-1.5">{String(row[h] ?? '')}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {entityType && (
            <div className="flex flex-wrap items-center gap-4 rounded-lg bg-surface-50 px-3 py-2.5 dark:bg-surface-800/50">
              <label className="flex items-center gap-2 text-sm font-medium">
                {t('Mode')}
                <select value={mode} onChange={(e) => setMode(e.target.value as 'create' | 'upsert')} className={input}>
                  <option value="create">{t('Create only')}</option>
                  <option value="upsert">{t('Upsert (update existing)')}</option>
                </select>
              </label>
              {mode === 'upsert' && (
                <label className="flex items-center gap-2 text-sm font-medium">
                  {t('Match existing rows by')}
                  <select value={upsertKey} onChange={(e) => setUpsertKey(e.target.value as 'id' | 'email')} className={input}>
                    <option value="id">{t('Id')}</option>
                    {hasEmailField && <option value="email">{t('Email')}</option>}
                  </select>
                </label>
              )}
              {mode === 'upsert' && !mapping[upsertKey] && (
                <span className="text-xs text-amber-600 dark:text-amber-400">{t('Map the “{column}” column above to match existing rows.', { column: fieldLabel(upsertKey) })}</span>
              )}
            </div>
          )}

          <div>
            <button onClick={execute} disabled={!entityType || busy} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} {plural(analysis.rowCount, { one: 'Import {count} row', other: 'Import {count} rows' })}
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {result.failed.length === 0 ? <CheckCircle2 size={16} className="text-emerald-600" /> : <XCircle size={16} className="text-amber-600" />}
            {result.updated > 0
              ? t('{created} created, {updated} updated of {total} {entity}', { created: result.created, updated: result.updated, total: result.total, entity: entityLabel(result.entityType) })
              : t('Imported {created} of {total} {entity}', { created: result.created, total: result.total, entity: entityLabel(result.entityType) })}
          </p>
          {result.failed.length > 0 && (
            <ul className="mt-2 max-h-48 list-inside list-disc overflow-y-auto text-xs text-red-600">
              {result.failed.map((f, i) => <li key={i}>{t('Row {row}: {error}', { row: f.row, error: f.error })}</li>)}
            </ul>
          )}
        </div>
      )}
      </>}
    </div>
  );
}
