import { FormEvent, useEffect, useState } from 'react';
import { Download, FileText, Loader2, Trash2 } from 'lucide-react';
import { apiDeleteStarterFile, apiListStarterFiles, apiOpenStarterFile, apiUploadStarterFile, StarterFile } from '../../api';
import { ConfirmModal } from '../ui/Modal';
import { useI18n } from '../../i18n';
import { translate } from '../../i18n/runtime';
import { useToast } from '../../toast';

/**
 * Documents the office offers every student at the start of an internship
 * (feedback #736). Staff publish them; students only download.
 */
export function StarterDocs({ canWrite }: { canWrite: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [files, setFiles] = useState<StarterFile[] | null>(null);
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<StarterFile | null>(null);

  const load = () => {
    apiListStarterFiles().then(setFiles).catch((e) => { setFiles([]); toast((e as Error).message, 'error'); });
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!canWrite && (!files || files.length === 0)) return null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!picked || !title.trim()) return;
    setBusy(true);
    try {
      const base64 = await readBase64(picked);
      await apiUploadStarterFile({ title: title.trim(), filename: picked.name, base64 });
      setTitle('');
      setPicked(null);
      toast(t('stage::Document published.'), 'success');
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-surface-800 dark:text-surface-100">{t('stage::Documents for students')}</h2>
        <p className="mt-1 text-sm text-surface-500">{t('stage::These files are offered to every student at the start of an internship.')}</p>
      </div>
      {files === null ? (
        <div className="flex items-center gap-2 py-4 text-sm text-surface-500"><Loader2 size={16} className="animate-spin" /> {t('Loading…')}</div>
      ) : files.length === 0 ? (
        <p className="text-sm text-surface-500">{t('stage::No document has been published yet.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <FileText size={16} className="shrink-0 text-surface-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{file.title}</p>
                <p className="truncate text-xs text-surface-400">{file.filename}</p>
              </div>
              <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" onClick={() => void apiOpenStarterFile(file.id).catch((err) => toast((err as Error).message, 'error'))}>
                <Download size={13} /> {t('Download')}
              </button>
              {canWrite && (
                <button type="button" className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600" onClick={() => setRemoving(file)} aria-label={t('Delete')}>
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-3 border-t border-surface-100 pt-4 dark:border-surface-800">
          <p className="text-xs text-surface-400">{t('stage::Upload a PDF, Word, PNG or JPEG (max 10 MB).')}</p>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('stage::Document title')} maxLength={200} required />
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,application/pdf,image/png,image/jpeg" onChange={(e) => setPicked(e.target.files?.[0] ?? null)} />
          <button type="submit" className="btn-primary" disabled={busy || !picked || !title.trim()}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : null} {t('stage::Publish the document')}
          </button>
        </form>
      )}
      {removing && (
        <ConfirmModal
          title={t('stage::Remove this document?')}
          confirmLabel={t('Delete')}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            const file = removing;
            setRemoving(null);
            apiDeleteStarterFile(file.id)
              .then(() => { toast(t('stage::Document removed.'), 'success'); load(); })
              .catch((e) => toast((e as Error).message, 'error'));
          }}
        />
      )}
    </section>
  );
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
