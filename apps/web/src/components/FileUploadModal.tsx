import { FormEvent, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { Modal } from './ui/Modal';
import { apiUploadCourseMaterial, CourseMaterial } from '../api';
import { formatBytes } from './FileList';
import { useI18n } from '../i18n';

/** Mirrors MAX_MATERIAL_BYTES in the materials plugin — the server refuses more. */
const MAX_MATERIAL_BYTES = 5 * 1024 * 1024;

/**
 * Upload one file onto a course.
 *
 * The size check here is a courtesy, not the gate: the plugin re-checks the
 * decoded byte length, so a bypassed input still gets a 400. Checking client-side
 * only avoids base64-encoding (and POSTing) a file that is already too large.
 *
 * Bytes travel as base64 because that is the materials plugin's contract — the
 * transactional outbox is JSONB, so nothing binary crosses the bus.
 */
export function FileUploadModal({
  courseId,
  classId,
  onClose,
  onUploaded,
}: {
  courseId: string;
  /** Uploads the file for ONE class's copy of the subject; omitted = course-wide. */
  classId?: string;
  onClose: () => void;
  onUploaded: (material: CourseMaterial) => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file || saving) return;
    if (file.size > MAX_MATERIAL_BYTES) {
      setError(t('The file exceeds the {size} limit.', { size: formatBytes(MAX_MATERIAL_BYTES) }));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        // readAsDataURL gives "data:<mime>;base64,<payload>" — only the payload is sent.
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error ?? new Error(t('The file could not be read')));
        reader.readAsDataURL(file);
      });
      const { material } = await apiUploadCourseMaterial({
        courseId,
        ...(classId ? { classId } : {}),
        title: title.trim() || file.name,
        description: description.trim() || undefined,
        originalName: file.name,
        mimeType: file.type || undefined,
        data,
      });
      onUploaded(material);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={t('Add a file')}
      description={t('The file will be visible to the students enrolled in this course.')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving || !file}>
            {saving ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Upload size={15} className="mr-1.5" />}
            {saving ? t('Sending…') : t('Send')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('File')}</label>
          <input
            className="field"
            type="file"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setError(null);
            }}
          />
          <p className="mt-1 text-xs text-surface-400">
            {file ? `${file.name} · ${formatBytes(file.size)}` : t('Maximum size: {size}.', { size: formatBytes(MAX_MATERIAL_BYTES) })}
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Title')}</label>
          <input
            className="field"
            type="text"
            placeholder={file ? file.name : t('Defaults to the file name')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
          />
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {t('Description')} <span className="font-normal text-surface-400">{t('(optional)')}</span>
          </label>
          <textarea
            className="field"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
          />
        </div>
      </div>
    </Modal>
  );
}
