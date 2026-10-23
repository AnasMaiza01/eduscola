import { FormEvent, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { Modal } from './ui/Modal';
import { apiPostCourseMessage, CourseMaterial } from '../api';
import { useI18n } from '../i18n';

/**
 * Publish a text announcement onto a course — no attachment, the sibling of
 * FileUploadModal in the same "Fichiers" feed (kind = 'post').
 */
export function PostComposerModal({
  courseId,
  classId,
  onClose,
  onPosted,
}: {
  courseId: string;
  /** Posts for ONE class's copy of the subject; omitted = course-wide. */
  classId?: string;
  onClose: () => void;
  onPosted: (material: CourseMaterial) => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { material } = await apiPostCourseMessage({
        courseId,
        ...(classId ? { classId } : {}),
        title: title.trim(),
        content: content.trim(),
      });
      onPosted(material);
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
      title={t('Post a message')}
      description={t('The message will be visible to the students enrolled in this course.')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving || !title.trim() || !content.trim()}>
            {saving ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Send size={15} className="mr-1.5" />}
            {saving ? t('Posting…') : t('Post')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Title')}</label>
          <input
            className="field"
            type="text"
            placeholder={t('E.g.: Thursday’s class is cancelled')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
          />
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Message')}</label>
          <textarea
            className="field"
            rows={5}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            maxLength={5000}
          />
        </div>
      </div>
    </Modal>
  );
}
