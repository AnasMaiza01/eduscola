import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Trash2, Users2 } from 'lucide-react';
import {
  apiCreateGroupAssignment, apiDeleteGroupAssignment, apiGetGroupAssignment, apiListClasses, apiListGroupAssignments, apiListRooms,
  apiMoveGroupStudent, apiResplitGroupAssignment, apiSetGroupRoom, apiUpdateGroupAssignment,
  ClassItem, GroupAssignment, GroupAssignmentKind, GroupAssignmentSummary, Room,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useToast } from '../toast';
import { EntityPicker } from './EntityPicker';
import { ConfirmModal, Modal } from './ui/Modal';
import { InputField } from './ui/Field';
import { Badge } from './ui/Badge';

/**
 * Affectations de groupes (feedback #505): choose a class and a number of groups, name the
 * evaluation and its period, then see the class cut into groups — each with its students and
 * a room. Students are split alphabetically, then can be moved between groups; a group's room
 * is picked from the rooms of the school, with a warning when the group does not fit.
 */

const KIND_LABEL: Record<GroupAssignmentKind, string> = { ds: 'DS', exam: 'Examen', retake: 'Rattrapage', other: 'Autre' };
const KINDS = Object.keys(KIND_LABEL) as GroupAssignmentKind[];
const fmt = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('fr-FR') : null);
const period = (a: { startDate: string | null; endDate: string | null }) =>
  a.startDate && a.endDate && a.endDate !== a.startDate ? `${fmt(a.startDate)} → ${fmt(a.endDate)}` : fmt(a.startDate ?? a.endDate) ?? '—';

export function GroupAssignments() {
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [list, setList] = useState<GroupAssignmentSummary[] | null>(null);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [open, setOpen] = useState<GroupAssignment | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState<GroupAssignmentSummary | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    try { setList(await apiListGroupAssignments(academicYearId)); } catch (e) { setList([]); toast((e as Error).message, 'error'); }
  }
  useEffect(() => { setOpen(null); setList(null); reload(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([])); }, [academicYearId]);
  useEffect(() => { apiListRooms().then(setRooms).catch(() => setRooms([])); }, []);

  async function run<T>(action: () => Promise<T>, done?: (r: T) => void) {
    setBusy(true);
    try { const r = await action(); done?.(r); } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(false); }
  }
  const show = (a: GroupAssignment) => { setOpen(a); reload(); };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Affectations de groupes</h2>
          <p className="text-sm text-surface-500">Répartissez une classe en groupes pour une évaluation : étudiants par groupe et salle.</p>
        </div>
        <button className="btn-primary" onClick={() => setCreating(true)}><Plus size={16} className="mr-1.5" /> Nouvelle affectation</button>
      </div>

      <div className="card p-0 overflow-hidden">
        {list === null ? (
          <div className="flex justify-center py-10"><Loader2 size={18} className="animate-spin text-surface-400" /></div>
        ) : list.length === 0 ? (
          <p className="py-10 text-center text-sm text-surface-400">Aucune affectation de groupes pour cette année universitaire.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Libellé</th><th className="px-4 py-2">Type</th><th className="px-4 py-2">Période</th>
                  <th className="px-4 py-2">Classe</th><th className="px-4 py-2 text-right">Groupes</th><th className="px-4 py-2 text-right">Étudiants</th><th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {list.map((a) => (
                  <tr key={a.id} className={open?.id === a.id ? 'bg-brand-50/60 dark:bg-brand-500/10' : ''}>
                    <td className="px-4 py-2 font-medium">{a.label}</td>
                    <td className="px-4 py-2"><Badge tone="neutral">{KIND_LABEL[a.kind] ?? a.kind}</Badge></td>
                    <td className="px-4 py-2 text-surface-500">{period(a)}</td>
                    <td className="px-4 py-2 text-surface-500">{a.className ?? '—'}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{a.groupCount}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{a.studentCount}</td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-1">
                        <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => run(() => apiGetGroupAssignment(a.id), setOpen)}>Ouvrir</button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title="Supprimer" aria-label={`Supprimer ${a.label}`} onClick={() => setDeleting(a)}><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && (
        <GroupDetail
          assignment={open}
          rooms={rooms}
          busy={busy}
          onClose={() => setOpen(null)}
          onEdit={() => setEditing(true)}
          onResplit={(n) => run(() => apiResplitGroupAssignment(open.id, n), show)}
          onRoom={(groupId, roomId) => run(() => apiSetGroupRoom(open.id, groupId, roomId), show)}
          onMove={(studentId, groupId) => run(() => apiMoveGroupStudent(open.id, studentId, groupId), show)}
        />
      )}

      {creating && (
        <AssignmentModal
          classes={classes}
          academicYearId={academicYearId}
          onClose={() => setCreating(false)}
          onSaved={(a) => { setCreating(false); show(a); }}
        />
      )}
      {editing && open && (
        <AssignmentModal
          assignment={open}
          classes={classes}
          academicYearId={academicYearId}
          onClose={() => setEditing(false)}
          onSaved={(a) => { setEditing(false); show(a); }}
        />
      )}
      {deleting && (
        <ConfirmModal
          title="Supprimer l'affectation ?"
          description={`« ${deleting.label} » et la répartition de ses groupes seront supprimées. Les examens ne sont pas touchés.`}
          confirmLabel="Supprimer"
          cancelLabel="Annuler"
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() => run(() => apiDeleteGroupAssignment(deleting.id), () => { if (open?.id === deleting.id) setOpen(null); setDeleting(null); reload(); })}
        />
      )}
    </section>
  );
}

function GroupDetail({
  assignment, rooms, busy, onClose, onEdit, onResplit, onRoom, onMove,
}: {
  assignment: GroupAssignment;
  rooms: Room[];
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onResplit: (groupCount: number) => void;
  onRoom: (groupId: string, roomId: string | null) => void;
  onMove: (studentId: string, groupId: string) => void;
}) {
  const [count, setCount] = useState(String(assignment.groups.length));
  const [confirmResplit, setConfirmResplit] = useState(false);
  useEffect(() => setCount(String(assignment.groups.length)), [assignment.id, assignment.groups.length]);
  const total = useMemo(() => assignment.groups.reduce((n, g) => n + g.students.length, 0), [assignment]);
  const n = parseInt(count, 10);
  const changed = Number.isFinite(n) && n >= 1 && n <= 40 && n !== assignment.groups.length;

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold"><Users2 size={16} /> {assignment.label}</h3>
          <p className="text-sm text-surface-500">
            {KIND_LABEL[assignment.kind] ?? assignment.kind} · {period(assignment)} · {assignment.className ?? '—'} · {total} étudiant{total > 1 ? 's' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-surface-500">
            <span className="mb-1 block">Nombre de groupes</span>
            <input className="field w-24" type="number" min={1} max={40} value={count} onChange={(e) => setCount(e.target.value)} />
          </label>
          <button className="btn-secondary" disabled={!changed || busy} onClick={() => setConfirmResplit(true)}>Répartir à nouveau</button>
          <button className="btn-secondary" onClick={onEdit}>Modifier</button>
          <button className="btn-secondary" onClick={onClose}>Fermer</button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {assignment.groups.map((g) => (
          <div key={g.id} className="rounded-xl border border-surface-200 p-3 dark:border-surface-700">
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-sm font-semibold">Groupe {g.position}</h4>
              <span className="text-xs text-surface-500">{g.students.length} étudiant{g.students.length > 1 ? 's' : ''}</span>
            </div>
            <label className="mb-2 block text-xs text-surface-500">
              <span className="mb-1 block">Salle</span>
              <select className="field" value={g.roomId ?? ''} disabled={busy} onChange={(e) => onRoom(g.id, e.target.value || null)}>
                <option value="">— Aucune —</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.capacity} places)</option>)}
              </select>
            </label>
            {g.overCapacity && (
              <p className="mb-2 rounded-lg bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                {g.students.length} étudiants pour {g.roomCapacity} places : la salle est trop petite.
              </p>
            )}
            <ul className="max-h-72 divide-y divide-surface-100 overflow-y-auto text-sm dark:divide-surface-800">
              {g.students.map((s) => (
                <li key={s.studentId} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate">{s.studentName ?? `#${s.studentId}`}</span>
                  {assignment.groups.length > 1 && (
                    <select
                      className="field h-8 w-28 shrink-0 py-0 text-xs"
                      value=""
                      disabled={busy}
                      aria-label={`Déplacer ${s.studentName ?? s.studentId}`}
                      onChange={(e) => e.target.value && onMove(s.studentId, e.target.value)}
                    >
                      <option value="">Déplacer…</option>
                      {assignment.groups.filter((o) => o.id !== g.id).map((o) => <option key={o.id} value={o.id}>Groupe {o.position}</option>)}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {confirmResplit && (
        <ConfirmModal
          title="Répartir à nouveau ?"
          description={`La classe sera redécoupée en ${n} groupe${n > 1 ? 's' : ''} (ordre alphabétique) : les déplacements d'étudiants faits à la main seront perdus. Les salles sont conservées par numéro de groupe.`}
          confirmLabel="Répartir"
          cancelLabel="Annuler"
          destructive={false}
          busy={busy}
          onClose={() => setConfirmResplit(false)}
          onConfirm={() => { setConfirmResplit(false); onResplit(n); }}
        />
      )}
    </div>
  );
}

/** Create (no `assignment`) or edit the label, type and period of an affectation. */
function AssignmentModal({
  assignment, classes, academicYearId, onClose, onSaved,
}: {
  assignment?: GroupAssignment;
  classes: ClassItem[];
  academicYearId?: string;
  onClose: () => void;
  onSaved: (a: GroupAssignment) => void;
}) {
  const [label, setLabel] = useState(assignment?.label ?? '');
  const [kind, setKind] = useState<GroupAssignmentKind>(assignment?.kind ?? 'ds');
  const [startDate, setStartDate] = useState(assignment?.startDate ?? '');
  const [endDate, setEndDate] = useState(assignment?.endDate ?? '');
  const [classId, setClassId] = useState(assignment?.classId ?? '');
  const [groupCount, setGroupCount] = useState('2');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useMemo(() => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })), [classes]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const n = parseInt(groupCount, 10);
    if (!label.trim()) return setError('Saisissez le libellé de l\'évaluation.');
    if (endDate && startDate && endDate < startDate) return setError('La date de fin ne peut pas être avant la date de début.');
    if (!assignment && !classId) return setError('Choisissez la classe.');
    if (!assignment && !(n >= 1 && n <= 40)) return setError('Le nombre de groupes doit être compris entre 1 et 40.');
    setSaving(true);
    try {
      const saved = assignment
        ? await apiUpdateGroupAssignment(assignment.id, { label: label.trim(), kind, startDate: startDate || null, endDate: endDate || null })
        : await apiCreateGroupAssignment({ label: label.trim(), kind, startDate: startDate || null, endDate: endDate || null, classId, groupCount: n, academicYearId });
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={submit}
      title={assignment ? 'Modifier l\'affectation' : 'Nouvelle affectation de groupes'}
      description="Précisez l'évaluation, sa période, la classe et le nombre de groupes."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Annuler</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="mr-1.5 animate-spin" />}{assignment ? 'Enregistrer' : 'Créer les groupes'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        <InputField label="Libellé" required value={label} onChange={(e) => setLabel(e.target.value)} placeholder="DS1 — Semestre 1" autoFocus />
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Type d'évaluation</label>
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value as GroupAssignmentKind)}>
            {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField label="Début de la période" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          <InputField label="Fin de la période" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
        </div>
        {!assignment && (
          <>
            <EntityPicker label="Classe" options={options} value={classId} onChange={setClassId} required allowClear={false} placeholder="Rechercher une classe…" />
            <InputField label="Nombre de groupes" type="number" min="1" max="40" required value={groupCount} onChange={(e) => setGroupCount(e.target.value)} hint="Les étudiants sont répartis par ordre alphabétique, puis vous pouvez les déplacer." />
          </>
        )}
      </div>
    </Modal>
  );
}
