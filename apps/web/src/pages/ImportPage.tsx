import { useRef, useState } from 'react';
import { CheckCircle2, FileUp, Loader2, Upload, XCircle } from 'lucide-react';
import { apiAnalyzeImport, apiExecuteImport, ImportAnalysis, ImportResult } from '../api';

/**
 * Bulk data import (/dashboard/import, Admin-only) — upload a CSV/XLSX file,
 * review the detected entity + column mapping (editable), then execute: rows
 * fan out to the owning plugin over the bus, with per-row failure reporting.
 */

export function ImportPage() {
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
  const [entityType, setEntityType] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function onPickFile(f: File | null) {
    if (!f) return;
    setError(null);
    setAnalysis(null);
    setResult(null);
    if (f.size > 3 * 1024 * 1024) {
      setError('File too large (max 3MB)');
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
      setResult(await apiExecuteImport({ filename: file.name, contentBase64: file.base64, entityType, mapping }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fields = analysis && entityType ? (analysis.entities[entityType] ?? []) : [];
  const input = 'rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800';

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Data Import</h1>
        <p className="text-sm text-surface-500">Upload a CSV or Excel file, review the column mapping, then import.</p>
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
          <p className="text-sm text-surface-500">{file ? file.name : 'Drop a CSV/XLSX file here, or'}</p>
          <button onClick={() => fileRef.current?.click()} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            <Upload size={15} /> Choose a file
          </button>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => onPickFile(e.target.files?.[0] ?? null)} />
        </div>
      </div>

      {busy && <div className="flex items-center gap-2 text-sm text-surface-400"><Loader2 size={16} className="animate-spin" /> Working…</div>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {analysis && (
        <div className="flex flex-col gap-4 rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm">
              <span className="font-semibold">{analysis.rowCount}</span> rows · columns: {analysis.headers.join(', ')}
            </p>
            <label className="ml-auto flex items-center gap-2 text-sm font-medium">
              Import as
              <select value={entityType} onChange={(e) => onEntityChange(e.target.value)} className={input}>
                <option value="">Select entity…</option>
                {Object.keys(analysis.entities).map((e) => <option key={e} value={e}>{e}</option>)}
              </select>
            </label>
          </div>

          {entityType && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map((f) => (
                <label key={f.field} className="text-sm font-medium">
                  {f.field} {f.required && <span className="text-red-500">*</span>}
                  <select
                    value={mapping[f.field] ?? ''}
                    onChange={(e) => setMapping({ ...mapping, [f.field]: e.target.value })}
                    className={`mt-1 block w-full ${input}`}
                  >
                    <option value="">— not mapped —</option>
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

          <div>
            <button onClick={execute} disabled={!entityType || busy} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} Import {analysis.rowCount} rows
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {result.failed.length === 0 ? <CheckCircle2 size={16} className="text-emerald-600" /> : <XCircle size={16} className="text-amber-600" />}
            Imported {result.created} of {result.total} {result.entityType}
          </p>
          {result.failed.length > 0 && (
            <ul className="mt-2 max-h-48 list-inside list-disc overflow-y-auto text-xs text-red-600">
              {result.failed.map((f, i) => <li key={i}>Row {f.row}: {f.error}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
