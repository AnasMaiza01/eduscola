import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArchiveRestore, Download, FileText, Loader2, Search, Library, Trash2, Upload } from 'lucide-react';
import {
  apiDeleteArchiveFile,
  apiDownloadArchiveFile,
  apiListArchiveFiles,
  apiRestoreArchiveFile,
  apiUploadArchiveFile,
  ARCHIVE_MAX_FILE_BYTES,
  ARCHIVE_TRASH_DAYS,
  type ArchiveFile,
} from '../api';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { ConfirmModal } from './ui/Modal';
import { Pager, usePaged } from './ui/Pager';
import { formatBytes } from './FileList';

/** One file of the current batch, while it is being sent. */
interface PendingUpload {
  key: string;
  name: string;
  size: number;
  sent: number;
  state: 'waiting' | 'sending' | 'done' | 'error';
  error?: string;
}

/**
 * The Library tab of /dashboard/import: the school keeps any file here (nothing
 * is read or imported from it) and downloads it again later. Several files can
 * be dropped at once; they are sent one after the other, each in slices, with
 * progress per file. Admin-only, like the page (and the gateway route).
 */
export function ImportArchive() {
  const { t, plural, formatDate } = useI18n();
  const toast = useToast();
  const [files, setFiles] = useState<ArchiveFile[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  // A deleted file goes to the trash for ARCHIVE_TRASH_DAYS and can be restored (feedback #535).
  const [trash, setTrash] = useState<ArchiveFile[]>([]);
  const [showTrash, setShowTrash] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ArchiveFile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, bin] = await Promise.all([apiListArchiveFiles(), apiListArchiveFiles(true)]);
      setFiles(res.files);
      setTotalBytes(res.totalBytes);
      setTrash(bin.files);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function uploadAll(list: File[]) {
    if (!list.length || uploading) return;
    const batch: PendingUpload[] = list.map((f, i) => ({
      key: `${Date.now()}-${i}-${f.name}`,
      name: f.name,
      size: f.size,
      sent: 0,
      state: f.size > ARCHIVE_MAX_FILE_BYTES ? 'error' : f.size === 0 ? 'error' : 'waiting',
      error:
        f.size > ARCHIVE_MAX_FILE_BYTES
          ? t('The file exceeds the {size} limit.', { size: formatBytes(ARCHIVE_MAX_FILE_BYTES) })
          : f.size === 0
            ? t('The file is empty.')
            : undefined,
    }));
    setPending(batch);
    setUploading(true);
    const patch = (key: string, next: Partial<PendingUpload>) =>
      setPending((cur) => cur.map((p) => (p.key === key ? { ...p, ...next } : p)));
    let stored = 0;
    for (let i = 0; i < list.length; i++) {
      const item = batch[i];
      if (item.state === 'error') continue;
      patch(item.key, { state: 'sending' });
      try {
        await apiUploadArchiveFile(list[i], note, (sent) => patch(item.key, { sent }));
        patch(item.key, { state: 'done', sent: item.size });
        stored++;
      } catch (e) {
        patch(item.key, { state: 'error', error: (e as Error).message });
      }
    }
    setUploading(false);
    if (stored) {
      toast(plural(stored, { one: '{count} file added to the library', other: '{count} files added to the library' }), 'success');
      setNote('');
      await load();
    }
    // A saved file now shows in the table below, where it can be deleted: keeping its upload row
    // made a deleted file look still there (feedback #532). Only failures stay, with their reason.
    setPending((cur) => cur.filter((p) => p.state === 'error'));
  }

  async function onDownload(f: ArchiveFile) {
    setBusyId(f.id);
    try {
      await apiDownloadArchiveFile(f);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function onDelete() {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await apiDeleteArchiveFile(confirmDelete.id);
      toast(t('Moved to the trash'), 'success');
      setConfirmDelete(null);
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function onRestore(f: ArchiveFile) {
    setBusyId(f.id);
    try {
      await apiRestoreArchiveFile(f.id);
      toast(t('File restored'), 'success');
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  /** The day a file in the trash is erased. */
  const erasedOn = (f: ArchiveFile) =>
    f.deletedAt ? new Date(new Date(f.deletedAt).getTime() + ARCHIVE_TRASH_DAYS * 86_400_000).toISOString() : null;

  const shown = showTrash ? trash : files;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return shown;
    return shown.filter((f) => f.originalName.toLowerCase().includes(q) || (f.note ?? '').toLowerCase().includes(q));
  }, [shown, query]);
  // Paged in the browser (feedback #534): the list is metadata only, so it is read whole and sliced here.
  const paged = usePaged(visible, 20);

  const input = 'rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800';

  return (
    <div className="flex flex-col gap-4">
      <div
        className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-surface-300 bg-white p-8 text-center dark:border-surface-700 dark:bg-surface-900"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void uploadAll(Array.from(e.dataTransfer.files ?? []));
        }}
      >
        <Library className="text-surface-400" size={28} aria-hidden />
        <p className="text-sm text-surface-500">
          {t('Drop files here, or choose them. Any format, up to {size} per file.', { size: formatBytes(ARCHIVE_MAX_FILE_BYTES) })}
        </p>
        <input
          className={`${input} w-full max-w-md`}
          placeholder={t('Note (optional), e.g. “2025 enrolment files”')}
          value={note}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
          disabled={uploading}
        />
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            void uploadAll(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <button
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {uploading ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
          {uploading ? t('Uploading…') : t('Choose files')}
        </button>
      </div>

      {pending.length > 0 && (
        <ul className="flex flex-col gap-2 rounded-xl border border-surface-200 bg-white p-4 text-sm dark:border-surface-800 dark:bg-surface-900">
          {pending.map((p) => {
            const pct = p.size ? Math.round((p.sent / p.size) * 100) : 0;
            return (
              <li key={p.key} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{p.name}</span>
                  <span className={`shrink-0 text-xs ${p.state === 'error' ? 'text-red-600' : 'text-surface-500'}`}>
                    {p.state === 'done' ? t('Saved') : p.state === 'error' ? t('Failed') : p.state === 'waiting' ? t('Waiting') : `${pct}%`}
                  </span>
                </div>
                {p.state !== 'error' && (
                  <div className="h-1.5 overflow-hidden rounded bg-surface-100 dark:bg-surface-800">
                    <div className="h-full bg-brand-600 transition-all" style={{ width: `${p.state === 'done' ? 100 : pct}%` }} />
                  </div>
                )}
                {p.error && <span className="text-xs text-red-600">{p.error}</span>}
              </li>
            );
          })}
        </ul>
      )}

      <div className="rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-200 p-4 dark:border-surface-800">
          <div>
            <h2 className="font-semibold">{showTrash ? t('Trash') : t('Files in the library')}</h2>
            <p className="text-xs text-surface-500">
              {showTrash
                ? t('A deleted file stays here {days} days, then it is erased. Restore it to put it back in the library.', { days: ARCHIVE_TRASH_DAYS })
                : plural(files.length, { one: '{count} file · {size}', other: '{count} files · {size}' }, { size: formatBytes(totalBytes) })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTrash((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
          >
            {showTrash ? <><Library size={14} aria-hidden /> {t('Back to the library')}</> : <><Trash2 size={14} aria-hidden /> {t('Trash ({count})', { count: trash.length })}</>}
          </button>
          <label className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" aria-hidden />
            <input
              className={`${input} pl-8`}
              placeholder={t('Search by name or note')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          </div>
        </div>

        {error && <p className="p-4 text-sm text-red-600">{error}</p>}
        {loading ? (
          <div className="flex justify-center p-8"><Loader2 className="animate-spin text-surface-400" /></div>
        ) : !visible.length ? (
          <p className="p-8 text-center text-sm text-surface-500">
            {shown.length ? t('No file matches your search.') : showTrash ? t('The trash is empty.') : t('The library is empty.')}
          </p>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-surface-500">
                <tr>
                  <th className="px-4 py-2">{t('File')}</th>
                  <th className="px-4 py-2">{t('Size')}</th>
                  {showTrash ? (
                    <>
                      <th className="px-4 py-2">{t('Deleted on')}</th>
                      <th className="px-4 py-2">{t('Deleted by')}</th>
                      <th className="px-4 py-2">{t('Erased on')}</th>
                    </>
                  ) : (
                    <>
                      <th className="px-4 py-2">{t('Added on')}</th>
                      <th className="px-4 py-2">{t('Added by')}</th>
                    </>
                  )}
                  <th className="px-4 py-2 text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((f) => (
                  <tr key={f.id} className="border-t border-surface-100 dark:border-surface-800">
                    <td className="px-4 py-2">
                      <div className="flex items-start gap-2">
                        <FileText size={15} className="mt-0.5 shrink-0 text-surface-400" aria-hidden />
                        <div className="min-w-0">
                          <div className="break-all font-medium">{f.originalName}</div>
                          {f.note && <div className="text-xs text-surface-500">{f.note}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-surface-500">{formatBytes(f.sizeBytes)}</td>
                    {showTrash ? (
                      <>
                        <td className="whitespace-nowrap px-4 py-2 text-surface-500">{formatDate(f.deletedAt ?? '', { dateStyle: 'short', timeStyle: 'short' }) || '—'}</td>
                        <td className="px-4 py-2 text-surface-500">{f.deletedBy ?? '—'}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-surface-500">{formatDate(erasedOn(f) ?? '', { dateStyle: 'short' }) || '—'}</td>
                      </>
                    ) : (
                      <>
                        <td className="whitespace-nowrap px-4 py-2 text-surface-500">{formatDate(f.createdAt, { dateStyle: 'short', timeStyle: 'short' }) || '—'}</td>
                        <td className="px-4 py-2 text-surface-500">{f.uploadedBy ?? '—'}</td>
                      </>
                    )}
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {showTrash ? (
                        <button
                          onClick={() => onRestore(f)}
                          disabled={busyId === f.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          {busyId === f.id ? <Loader2 size={13} className="animate-spin" /> : <ArchiveRestore size={13} />}
                          {t('Restore')}
                        </button>
                      ) : (
                      <>
                      <button
                        onClick={() => onDownload(f)}
                        disabled={busyId === f.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-xs font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800"
                      >
                        {busyId === f.id ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                        {t('Download')}
                      </button>
                      <button
                        onClick={() => setConfirmDelete(f)}
                        aria-label={t('Delete')}
                        title={t('Delete')}
                        className="ml-2 inline-flex items-center rounded-lg border border-surface-200 p-1.5 text-red-600 hover:bg-red-50 dark:border-surface-700 dark:hover:bg-red-500/10"
                      >
                        <Trash2 size={13} />
                      </button>
                      </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager paged={paged} />
          </>
        )}
      </div>

      {confirmDelete && (
        <ConfirmModal
          title={t('Move this file to the trash?')}
          description={t('“{name}” goes to the trash: you can restore it for {days} days, then it is erased.', { name: confirmDelete.originalName, days: ARCHIVE_TRASH_DAYS })}
          confirmLabel={t('Move to the trash')}
          busy={deleting}
          onConfirm={onDelete}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
