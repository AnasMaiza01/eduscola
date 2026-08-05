import { useEffect, useMemo, useState, FormEvent } from 'react';
import { DoorOpen, Plus, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, X, Search, Users } from 'lucide-react';
import { apiListRooms, apiCreateRoom, apiUpdateRoom, apiDeleteRoom, Room, RoomInput } from '../api';
import { useAuth } from '../auth';

const PAGE_SIZE = 8;

const ROOM_TYPE_LABELS: Record<string, string> = {
  amphi: 'Amphitheatre',
  salle: 'Room',
  tp_lab: 'TP lab',
  td_room: 'TD room',
};

/**
 * Rooms: paginated list of physical rooms (name, code, capacity, equipment) with
 * search, a create/edit modal (equipment entered as comma-separated tags), and
 * delete. Room codes are unique per tenant (duplicate → surfaced error).
 */
export function RoomsPage() {
  // Mirrors the gateway rule: everyone may read rooms, only Admin/Manager may
  // change them. Read-only roles get the list without the write affordances.
  const { user } = useAuth();
  const canManage = user?.role === 'Admin' || user?.role === 'Manager';
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ room: Room | null } | null>(null);
  const [deleting, setDeleting] = useState<Room | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setRooms(await apiListRooms({ search: search.trim() || undefined }));
      setPage(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(reload, 200);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageCount = Math.max(1, Math.ceil(rooms.length / PAGE_SIZE));
  const current = useMemo(() => rooms.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [rooms, page]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteRoom(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Rooms</h1>
          <p className="mt-1 text-surface-500">Physical locations where classes take place.</p>
        </div>
        {canManage ? (
          <button className="btn-primary" onClick={() => setEditing({ room: null })}>
            <Plus size={16} className="mr-1.5" /> Add Room
          </button>
        ) : null}
      </div>

      <div className="card">
        {/* Full width, like every other list page's search (Students, Teachers,
            Parents). It was capped at max-w-sm, which left ~two thirds of the
            card empty next to it. */}
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input
            className="field pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or code"
            aria-label="Search rooms by name or code"
          />
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : rooms.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center"><DoorOpen size={26} className="text-surface-400" /><p className="text-sm text-surface-500">No rooms yet.</p></div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">Room</th>
                    <th className="px-4 py-3 font-medium">Code</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Capacity</th>
                    <th className="px-4 py-3 font-medium">Equipment</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((r) => (
                    <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-medium">
                        {r.name}
                        {r.description && <span className="block text-xs font-normal text-surface-400">{r.description}</span>}
                      </td>
                      <td className="px-4 py-3"><span className="rounded-md bg-surface-100 px-2 py-0.5 font-mono text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">{r.code}</span></td>
                      <td className="px-4 py-3">
                        {r.type ? <span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300">{ROOM_TYPE_LABELS[r.type]}</span> : <span className="text-surface-400">—</span>}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300"><span className="inline-flex items-center gap-1"><Users size={14} className="text-surface-400" />{r.capacity}</span></td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {r.equipment.length === 0 ? <span className="text-surface-400">—</span> : r.equipment.map((e) => (
                            <span key={e} className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{e}</span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {canManage ? (
                            <>
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title="Edit" onClick={() => setEditing({ room: r })}><Pencil size={15} /></button>
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title="Delete" onClick={() => setDeleting(r)}><Trash2 size={15} /></button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>{rooms.length} room{rooms.length === 1 ? '' : 's'} · page {page} of {pageCount}</span>
              <div className="flex items-center gap-1">
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft size={16} /></button>
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}><ChevronRight size={16} /></button>
              </div>
            </div>
          </>
        )}
      </div>

      {editing && <RoomModal room={editing.room} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {deleting && <ConfirmDelete name={`${deleting.name} (${deleting.code})`} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

function RoomModal({ room, onClose, onSaved }: { room: Room | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState({
    name: room?.name ?? '',
    code: room?.code ?? '',
    capacity: room?.capacity ?? 30,
    equipment: (room?.equipment ?? []).join(', '),
    description: room?.description ?? '',
    type: room?.type ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form, v: string | number) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const capacity = Number(form.capacity);
      if (!(capacity > 0)) throw new Error('Capacity must be greater than 0');
      const payload: RoomInput = {
        name: form.name.trim(),
        code: form.code.trim(),
        capacity,
        equipment: form.equipment.split(',').map((s) => s.trim()).filter(Boolean),
        description: form.description.trim() || null,
        type: (form.type || null) as RoomInput['type'],
      };
      if (room) await apiUpdateRoom(room.id, payload);
      else await apiCreateRoom({ ...payload, description: payload.description ?? undefined });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{room ? 'Edit room' : 'Add room'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Code</label>
            <input className="field" value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="e.g. A-101" required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Capacity</label>
            <input className="field" type="number" min={1} value={form.capacity} onChange={(e) => set('capacity', Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Type <span className="text-surface-400">(optional)</span></label>
            <select className="field" value={form.type} onChange={(e) => set('type', e.target.value)}>
              <option value="">Not specified</option>
              <option value="amphi">Amphitheatre</option>
              <option value="salle">Room</option>
              <option value="tp_lab">TP lab</option>
              <option value="td_room">TD room</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Equipment <span className="text-surface-400">(comma-separated)</span></label>
            <input className="field" value={form.equipment} onChange={(e) => set('equipment', e.target.value)} placeholder="Projector, Whiteboard" />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Description <span className="text-surface-400">(optional)</span></label>
            <input className="field" value={form.description} onChange={(e) => set('description', e.target.value)} />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? 'Saving…' : room ? 'Save changes' : 'Add room'}</button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({ name, onCancel, onConfirm }: { name: string; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Delete room?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">This permanently removes <span className="font-medium">{name}</span>. This cannot be undone.</p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60" onClick={async () => { setBusy(true); await onConfirm(); }} disabled={busy}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />} Delete
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}
