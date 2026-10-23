import { useEffect, useState } from 'react';
import { MessageSquarePlus, Plus } from 'lucide-react';
import {
  apiListCourseMaterials,
  apiOpenMaterialFile,
  apiDeleteCourseMaterial,
  CourseMaterial,
} from '../api';
import { useSubscription } from '../subscription';
import { useToast } from '../toast';
import { useI18n } from '../i18n';
import { ConfirmModal } from './ui/Modal';
import { FileList } from './FileList';
import { FileUploadModal } from './FileUploadModal';
import { PostComposerModal } from './PostComposerModal';

/**
 * The "Fichiers" tab of a course — teacher-uploaded documents AND text posts
 * (announcements with no attachment) that the enrolled students see, mixed
 * into one chronological feed (`CourseMaterial.kind` tells a row apart).
 *
 * This is the whole of the former "E-Learning" module: the Moodle plugin it sat
 * next to was removed, and course files (now also course posts) are what
 * actually served students.
 *
 * Authority is the server's, not this component's. `GET/POST/DELETE /materials`
 * (+ `POST /materials/posts`) run behind `@Feature('course-materials')` plus
 * ScopeService, which lets a teacher touch only the courses they teach and a
 * student only the ones they are enrolled in, and refuses a scoped Student/
 * Parent any write at all. `canWrite` here simply keeps the app from rendering
 * a button that would 403 — the same arrangement every other page in the
 * dashboard uses.
 */
export function CourseFilesTab({ courseId, classId }: { courseId: string; classId?: string }) {
  const { t, plural } = useI18n();
  const toast = useToast();
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('course-materials');

  const [materials, setMaterials] = useState<CourseMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [deleting, setDeleting] = useState<CourseMaterial | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiListCourseMaterials(courseId, classId)
      .then((r) => { if (live) setMaterials(r.materials); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [courseId, classId]);

  async function onDownload(m: CourseMaterial) {
    setDownloadingId(m.id);
    try {
      await apiOpenMaterialFile(m.id, m.originalName ?? '');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setDownloadingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await apiDeleteCourseMaterial(deleting.id);
      setMaterials((prev) => prev.filter((m) => m.id !== deleting.id));
      toast(deleting.kind === 'post' ? t('Message deleted.') : t('File deleted.'), 'success');
      setDeleting(null);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const fileCount = materials.filter((m) => m.kind !== 'post').length;
  const postCount = materials.length - fileCount;

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('course-files::Course files')}</h2>
          <p className="mt-0.5 text-xs text-surface-400">
            {materials.length === 0
              ? t('Documents and messages made available to students.')
              : t('{files} · {posts} · visible to enrolled students.', {
                files: plural(fileCount, { one: '{count} file', other: '{count} files' }),
                posts: plural(postCount, { one: '{count} message', other: '{count} messages' }),
              })}
          </p>
        </div>
        {mayWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary" onClick={() => setPosting(true)}>
              <MessageSquarePlus size={15} className="mr-1.5" /> {t('Post a message')}
            </button>
            <button type="button" className="btn-primary" onClick={() => setUploading(true)}>
              <Plus size={15} className="mr-1.5" /> {t('Add a file')}
            </button>
          </div>
        )}
      </div>

      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      ) : (
        <FileList
          materials={materials}
          loading={loading}
          busyId={downloadingId}
          onDownload={onDownload}
          onDelete={mayWrite ? setDeleting : undefined}
        />
      )}

      {uploading && (
        <FileUploadModal
          courseId={courseId}
          classId={classId}
          onClose={() => setUploading(false)}
          onUploaded={(material) => {
            setMaterials((prev) => [material, ...prev]);
            toast(t('File added.'), 'success');
          }}
        />
      )}

      {posting && (
        <PostComposerModal
          courseId={courseId}
          classId={classId}
          onClose={() => setPosting(false)}
          onPosted={(material) => {
            setMaterials((prev) => [material, ...prev]);
            toast(t('Message posted.'), 'success');
          }}
        />
      )}

      {deleting && (
        <ConfirmModal
          title={deleting.kind === 'post' ? t('Delete this message?') : t('Delete this file?')}
          description={
            deleting.kind === 'post'
              ? t('“{title}” will be permanently deleted and no longer visible to students.', { title: deleting.title })
              : t('“{title}” will be permanently deleted and no longer available to students.', { title: deleting.title })
          }
          confirmLabel={t('Delete')}
          cancelLabel={t('Cancel')}
          destructive
          busy={busy}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
