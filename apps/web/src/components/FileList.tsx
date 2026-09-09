import { Download, FileText, Loader2, Trash2 } from 'lucide-react';
import { CourseMaterial } from '../api';

/**
 * The file rows of a course's "Fichiers" tab — presentation only.
 *
 * It owns no fetching and no permission logic: the parent (CourseFilesTab)
 * decides whether `onDelete` is passed at all, which is what hides the delete
 * control for a student. That mirrors the server, where the delete route is
 * refused by ScopeService rather than by the absence of a button.
 */

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

export function FileList({
  materials,
  loading,
  busyId,
  onDownload,
  onDelete,
}: {
  materials: CourseMaterial[];
  loading: boolean;
  /** id of the row whose download is in flight (the file is fetched, then saved). */
  busyId: string | null;
  onDownload: (m: CourseMaterial) => void;
  /** Omitted for read-only viewers — no delete control is rendered at all. */
  onDelete?: (m: CourseMaterial) => void;
}) {
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-surface-400">
        <Loader2 size={16} className="animate-spin" /> Chargement…
      </div>
    );
  }

  if (materials.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-center">
        <FileText size={22} className="text-surface-300 dark:text-surface-600" />
        <p className="text-sm text-surface-500">Aucun fichier pour ce cours.</p>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-surface-100 dark:divide-surface-800">
      {materials.map((m) => (
        <li key={m.id} className="flex items-center gap-3 py-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-100 text-surface-500 dark:bg-surface-800">
            <FileText size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-surface-700 dark:text-surface-300">{m.title}</span>
            <span className="block truncate text-xs text-surface-400">
              {m.originalName} · {formatBytes(m.sizeBytes)} · {formatDate(m.createdAt)}
              {m.uploadedBy ? ` · ${m.uploadedBy}` : ''}
            </span>
            {m.description && (
              <span className="mt-0.5 block truncate text-xs text-surface-500">{m.description}</span>
            )}
          </span>
          <button
            type="button"
            onClick={() => onDownload(m)}
            disabled={busyId === m.id}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-surface-600 hover:bg-surface-100 disabled:opacity-50 dark:text-surface-300 dark:hover:bg-surface-800"
            title="Télécharger"
          >
            {busyId === m.id ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
            <span className="hidden sm:inline">Télécharger</span>
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={() => onDelete(m)}
              className="inline-flex items-center rounded-lg px-2 py-1.5 text-surface-400 hover:text-red-600"
              title="Supprimer le fichier"
            >
              <Trash2 size={15} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
