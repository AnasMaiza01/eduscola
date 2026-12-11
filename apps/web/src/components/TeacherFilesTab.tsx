import { FormEvent, useEffect, useState } from 'react';
import { Download, FileText, Loader2, Star, Trash2 } from 'lucide-react';
import {
  apiAddTeacherFile, apiDeleteTeacherFile, apiListTeacherFiles, apiOpenTeacherFile, apiSetTeacherFileKind, TeacherFileMeta,
} from '../api';
import { ConfirmModal } from './ui/Modal';
import { useI18n } from '../i18n';
import { translate } from '../i18n/runtime';
import { useToast } from '../toast';

/** CV and other files linked to one teacher (feedback #734). */
export function TeacherFilesTab({ teacherId, mayWrite }: { teacherId: string; mayWrite: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [files, setFiles] = useState<TeacherFileMeta[] | null>(null);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<'file' | 'cv'>('file');
  const [picked, setPicked] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<TeacherFileMeta | null>(null);

  const load = () => {
    apiListTeacherFiles(teacherId).then(setFiles).catch((e) => { setFiles([]); toast((e as Error).message, 'error'); });
  };
  useEffect(load, [teacherId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!picked) return;
    setBusy(true);
    try {
      const base64 = await readBase64(picked);
      await apiAddTeacherFile(teacherId, { title: title.trim() || picked.name, kind, filename: picked.name, base64 });
      setTitle('');
      setPicked(null);
      setKind('file');
      toast(t('File added.'), 'success');
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function markCv(file: TeacherFileMeta) {
    try {
      await apiSetTeacherFileKind(teacherId, file.id, file.kind === 'cv' ? 'file' : 'cv');
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-surface-800 dark:text-surface-100">{t('Files')}</h2>
        <p className="mt-1 text-sm text-surface-500">{t('The CV is the file other people should open first.')}</p>
      </div>

      {files === null ? (
        <div className="flex items-center gap-2 py-6 text-sm text-surface-500"><Loader2 size={16} className="animate-spin" /> {t('Loading…')}</div>
      ) : files.length === 0 ? (
        <p className="text-sm text-surface-500">{t('No file is linked to this teacher yet.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <FileText size={16} className="shrink-0 text-surface-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {file.title || file.filename}
                  {file.kind === 'cv' && <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">{t('CV')}</span>}
                </p>
                <p className="truncate text-xs text-surface-400">{file.filename} · {sizeLabel(file.size)}</p>
              </div>
              <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" onClick={() => void apiOpenTeacherFile(teacherId, file.id).catch((e) => toast((e as Error).message, 'error'))}>
                <Download size={13} /> {t('Download')}
              </button>
              {mayWrite && (
                <>
                  <button type="button" className="rounded-lg px-2 py-1.5 text-xs font-medium text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => void markCv(file)}>
                    <Star size={13} className={'mr-1 inline ' + (file.kind === 'cv' ? 'fill-amber-400 text-amber-500' : '')} />
                    {file.kind === 'cv' ? t('CV') : t('Mark as CV')}
                  </button>
                  <button type="button" className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600" onClick={() => setRemoving(file)} aria-label={t('Delete')}>
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {mayWrite && (
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-3 border-t border-surface-100 pt-4 dark:border-surface-800">
          <p className="text-xs text-surface-400">{t('Upload a PDF, Word, PNG or JPEG (max 10 MB).')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('Title')} maxLength={200} />
            <select className="field" value={kind} onChange={(e) => setKind(e.target.value === 'cv' ? 'cv' : 'file')}>
              <option value="file">{t('File')}</option>
              <option value="cv">{t('Add the CV')}</option>
            </select>
          </div>
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
          <button type="submit" className="btn-primary" disabled={busy || !picked}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : null} {t('Add a file')}
          </button>
        </form>
      )}

      {removing && (
        <ConfirmModal
          title={t('Remove this file?')}
          confirmLabel={t('Delete')}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            const file = removing;
            setRemoving(null);
            apiDeleteTeacherFile(teacherId, file.id)
              .then(() => { toast(t('File removed.'), 'success'); load(); })
              .catch((e) => toast((e as Error).message, 'error'));
          }}
        />
      )}
    </div>
  );
}

function sizeLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? '');
      const comma = raw.indexOf(',');
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.onerror = () => reject(reader.error ?? new Error(translate('Failed to load file')));
    reader.readAsDataURL(file);
  });
}
