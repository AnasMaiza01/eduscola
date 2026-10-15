import { useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { apiSetSeanceSlots, SeanceSlot } from '../../api';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../toast';

type Row = { label: string; dayGroup: 'weekdays' | 'saturday'; startTime: string; endTime: string };

const GROUPS: Array<{ key: Row['dayGroup']; title: string }> = [
  { key: 'weekdays', title: 'Du lundi au vendredi' },
  { key: 'saturday', title: 'Samedi' },
];

/**
 * Edit the school's séance time slots (feedback #481): the named periods the
 * séance form offers ("Séance 1 · 08:30–10:00"). They are a shortcut for the
 * start and end time — a séance keeps its own times, so changing a slot here
 * rewrites no existing séance.
 */
export function SlotsEditorModal({ slots, onClose, onSaved }: { slots: SeanceSlot[]; onClose: () => void; onSaved: (slots: SeanceSlot[], isDefault: boolean) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(slots.map(({ label, dayGroup, startTime, endTime }) => ({ label, dayGroup, startTime, endTime })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = (index: number, change: Partial<Row>) => setRows((rs) => rs.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const add = (group: Row['dayGroup']) => {
    const n = rows.filter((r) => r.dayGroup === group).length + 1;
    setRows((rs) => [...rs, { label: `Séance ${n}`, dayGroup: group, startTime: '08:00', endTime: '09:30' }]);
  };

  async function save(next: Row[]) {
    setSaving(true);
    setError(null);
    try {
      const r = await apiSetSeanceSlots(next);
      toast(next.length === 0 ? 'Créneaux par défaut rétablis.' : 'Créneaux enregistrés.');
      onSaved(r.slots, r.isDefault);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      title="Créneaux de séance"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <button type="button" className="text-sm font-medium text-surface-500 hover:underline" disabled={saving} onClick={() => void save([])}>
            Rétablir les créneaux par défaut
          </button>
          <div className="flex gap-2">
            <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose} disabled={saving}>
              Annuler
            </button>
            <button type="button" className="btn-primary" onClick={() => void save(rows)} disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} Enregistrer
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        <p className="text-sm text-surface-500">
          Ces créneaux se choisissent dans le formulaire d'une séance et remplissent l'heure de début et de fin. Une séance garde ses propres heures : modifier un créneau ne change aucune séance existante.
        </p>
        {GROUPS.map((g) => (
          <div key={g.key} className="space-y-2">
            <h3 className="text-sm font-semibold">{g.title}</h3>
            {rows.map((r, i) =>
              r.dayGroup !== g.key ? null : (
                <div key={i} className="grid grid-cols-[1fr_7rem_7rem_auto] items-center gap-2">
                  <input className="field" value={r.label} onChange={(e) => patch(i, { label: e.target.value })} aria-label="Nom du créneau" maxLength={60} />
                  <input type="time" className="field" value={r.startTime} onChange={(e) => patch(i, { startTime: e.target.value })} aria-label="Début" />
                  <input type="time" className="field" value={r.endTime} onChange={(e) => patch(i, { endTime: e.target.value })} aria-label="Fin" />
                  <button type="button" className="btn-icon text-red-600" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label="Supprimer ce créneau" title="Supprimer ce créneau">
                    <Trash2 size={15} />
                  </button>
                </div>
              ),
            )}
            {rows.filter((r) => r.dayGroup === g.key).length === 0 && <p className="text-xs text-surface-400">Aucun créneau : les heures se saisissent à la main.</p>}
            <button type="button" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => add(g.key)}>
              <Plus size={14} /> Ajouter un créneau
            </button>
          </div>
        ))}
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}
