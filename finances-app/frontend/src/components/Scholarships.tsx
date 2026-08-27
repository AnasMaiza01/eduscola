import { useEffect, useState } from 'preact/hooks';
import { api, qs } from '../api';
import { SCHOLARSHIP_STATUS, SCHOLARSHIP_TYPES, fmtDate, fmtMoney, label, todayIso } from '../format';
import type { Scholarship, Student } from '../types';
import {
  Badge,
  Btn,
  Card,
  EmptyRow,
  ErrorBox,
  Field,
  Modal,
  PageHeader,
  SelectInput,
  TextInput,
  errText,
  iconBtn,
  rowHover,
  tdCls,
  thCls,
} from '../ui';

const PERCENT_TYPES = ['partial', 'merit', 'need'];

interface Form {
  id?: string;
  studentId: string;
  type: string;
  amount: string;
  percentage: string;
  startDate: string;
  endDate: string;
  provider: string;
  status: string;
}

const emptyForm = (): Form => ({
  studentId: '',
  type: 'partial',
  amount: '',
  percentage: '',
  startDate: todayIso(),
  endDate: '',
  provider: '',
  status: 'active',
});

export function Scholarships() {
  const [rows, setRows] = useState<Scholarship[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ studentId: '', type: '', status: '' });

  useEffect(() => {
    api<Student[]>('/api/students').then(setStudents).catch(() => undefined);
  }, []);

  async function load() {
    try {
      setRows(await api<Scholarship[]>(`/api/scholarships${qs({ ...filters })}`));
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }
  useEffect(() => { load(); }, [filters]);

  async function save(e: Event) {
    e.preventDefault();
    if (!form) return;
    try {
      await api(form.id ? `/api/scholarships/${form.id}` : '/api/scholarships', {
        method: form.id ? 'PUT' : 'POST',
        body: {
          studentId: form.studentId,
          type: form.type,
          amount: Number(form.amount) || 0,
          percentage: Number(form.percentage) || 0,
          startDate: form.startDate,
          endDate: form.endDate,
          provider: form.provider,
          status: form.status,
        },
      });
      setForm(null);
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function remove(s: Scholarship) {
    if (!window.confirm('Supprimer cette bourse ?')) return;
    try {
      await api(`/api/scholarships/${s.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  const studentName = (id: string) => students.find((s) => s.id === id);
  const valueLabel = (s: Scholarship): string =>
    PERCENT_TYPES.includes(s.type) && s.percentage
      ? `${s.percentage}% de réduction`
      : s.amount > 0
        ? fmtMoney(s.amount)
        : '—';

  return (
    <div>
      <PageHeader title="Bourses" subtitle="Bourses et réductions accordées aux étudiants">
        <Btn onClick={() => setForm(emptyForm())}>+ Nouvelle bourse</Btn>
      </PageHeader>

      <ErrorBox message={error} />

      <Card
        title={`${rows.length} bourse(s)`}
        right={
          <div class="flex flex-wrap items-center gap-2">
            <SelectInput value={filters.studentId} onChange={(e) => setFilters({ ...filters, studentId: (e.target as HTMLSelectElement).value })} class="!w-56">
              <option value="">Tous les étudiants</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>{s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})</option>
              ))}
            </SelectInput>
            <SelectInput value={filters.type} onChange={(e) => setFilters({ ...filters, type: (e.target as HTMLSelectElement).value })} class="!w-36">
              <option value="">Tous types</option>
              {Object.entries(SCHOLARSHIP_TYPES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectInput>
            <SelectInput value={filters.status} onChange={(e) => setFilters({ ...filters, status: (e.target as HTMLSelectElement).value })} class="!w-36">
              <option value="">Tous statuts</option>
              {Object.entries(SCHOLARSHIP_STATUS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectInput>
          </div>
        }
      >
        <div class="overflow-x-auto">
          <table class="w-full">
            <thead class="border-b border-slate-100 bg-slate-50/60">
              <tr>
                <th class={thCls}>Étudiant</th>
                <th class={thCls}>Type</th>
                <th className={`${thCls} text-right`}>Valeur</th>
                <th class={thCls}>Début</th>
                <th class={thCls}>Fin</th>
                <th class={thCls}>Bailleur</th>
                <th class={thCls}>Statut</th>
                <th className={`${thCls} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-50">
              {rows.map((s) => {
                const st = studentName(s.studentId);
                return (
                  <tr key={s.id} class={rowHover}>
                    <td className={`${tdCls} font-medium`}>
                      {st ? `${st.firstName} ${st.lastName}` : s.studentId}
                      <span className="ml-1 text-xs text-slate-400">{st?.code}</span>
                    </td>
                    <td className={tdCls}>{label(SCHOLARSHIP_TYPES, s.type)}</td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums`}>{valueLabel(s)}</td>
                    <td className={tdCls}>{fmtDate(s.startDate)}</td>
                    <td className={tdCls}>{fmtDate(s.endDate)}</td>
                    <td className={`${tdCls} text-slate-500`}>{s.provider || '—'}</td>
                    <td className={tdCls}>
                      <Badge value={s.status} label={label(SCHOLARSHIP_STATUS, s.status)} />
                    </td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      <button
                        class={iconBtn}
                        title="Modifier"
                        onClick={() =>
                          setForm({
                            id: s.id,
                            studentId: s.studentId,
                            type: s.type,
                            amount: String(s.amount ?? ''),
                            percentage: s.percentage != null ? String(s.percentage) : '',
                            startDate: (s.startDate || '').slice(0, 10),
                            endDate: (s.endDate || '').slice(0, 10),
                            provider: s.provider ?? '',
                            status: s.status,
                          })
                        }
                      >
                        ✎
                      </button>
                      <button class={iconBtn} title="Supprimer" onClick={() => remove(s)}>🗑</button>
                    </td>
                  </tr>
                );
              })}
              {!rows.length && <EmptyRow colSpan={8} />}
            </tbody>
          </table>
        </div>
      </Card>

      {form && (
        <Modal title={form.id ? 'Modifier la bourse' : 'Nouvelle bourse'} onClose={() => setForm(null)}>
          <form onSubmit={save} class="grid grid-cols-2 gap-4">
            <div class="col-span-2">
              <Field label="Étudiant" required>
                <SelectInput value={form.studentId} required onChange={(e) => setForm({ ...form, studentId: (e.target as HTMLSelectElement).value })}>
                  <option value="">— Choisir un étudiant —</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>{s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})</option>
                  ))}
                </SelectInput>
              </Field>
            </div>
            <Field label="Type" required>
              <SelectInput value={form.type} onChange={(e) => setForm({ ...form, type: (e.target as HTMLSelectElement).value })}>
                {Object.entries(SCHOLARSHIP_TYPES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Statut">
              <SelectInput value={form.status} onChange={(e) => setForm({ ...form, status: (e.target as HTMLSelectElement).value })}>
                {Object.entries(SCHOLARSHIP_STATUS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </Field>
            {PERCENT_TYPES.includes(form.type) ? (
              <div class="col-span-2">
                <Field label="Pourcentage de réduction (%)" required hint="Appliqué au total des frais actifs de l'étudiant.">
                  <TextInput type="number" min="0" max="100" step="0.1" value={form.percentage} required
                    onInput={(e) => setForm({ ...form, percentage: (e.target as HTMLInputElement).value })} />
                </Field>
              </div>
            ) : (
              <div class="col-span-2">
                <Field label={form.type === 'full' ? 'Montant (calculé automatiquement)' : 'Montant (DT)'}>
                  <TextInput type="number" min="0" step="0.001" value={form.amount}
                    disabled={form.type === 'full'}
                    placeholder={form.type === 'full' ? 'Bourse complète' : ''}
                    onInput={(e) => setForm({ ...form, amount: (e.target as HTMLInputElement).value })} />
                </Field>
              </div>
            )}
            <Field label="Date de début" required>
              <TextInput type="date" value={form.startDate} required max="2999-12-31"
                onInput={(e) => setForm({ ...form, startDate: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Date de fin">
              <TextInput type="date" value={form.endDate} max="2999-12-31"
                onInput={(e) => setForm({ ...form, endDate: (e.target as HTMLInputElement).value })} />
            </Field>
            {form.type === 'external' && (
              <div class="col-span-2">
                <Field label="Bailleur / Organisme externe">
                  <TextInput value={form.provider} placeholder="ex : Fondation XYZ"
                    onInput={(e) => setForm({ ...form, provider: (e.target as HTMLInputElement).value })} />
                </Field>
              </div>
            )}
            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setForm(null)}>Annuler</Btn>
              <Btn type="submit">{form.id ? 'Enregistrer' : 'Créer'}</Btn>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
