import { useEffect, useState } from 'preact/hooks';
import { api, qs } from '../api';
import { INVOICE_STATUSES, fmtDate, fmtMoney, parseItems, todayIso } from '../format';
import type { Invoice, Student } from '../types';
import {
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

interface FormItem {
  description: string;
  amount: string;
}

interface InvForm {
  id?: string;
  studentId: string;
  issuedDate: string;
  dueDate: string;
  status: string;
  items: FormItem[];
}

const emptyForm = (): InvForm => ({
  studentId: '',
  issuedDate: todayIso(),
  dueDate: '',
  status: 'draft',
  items: [{ description: '', amount: '' }],
});

export function Invoices() {
  const [rows, setRows] = useState<Invoice[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [form, setForm] = useState<InvForm | null>(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ studentId: '', status: '' });

  useEffect(() => {
    api<Student[]>('/api/students').then(setStudents).catch(() => undefined);
  }, []);

  async function load() {
    try {
      setRows(await api<Invoice[]>(`/api/invoices${qs({ ...filters })}`));
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }
  useEffect(() => { load(); }, [filters]);

  async function save(e: Event) {
    e.preventDefault();
    if (!form) return;
    const items = form.items
      .map((it) => ({ description: it.description.trim() || 'Article', amount: Number(it.amount) }))
      .filter((it) => it.amount > 0);
    if (!items.length) {
      setError('Ajoutez au moins une ligne avec un montant positif.');
      return;
    }
    try {
      await api(form.id ? `/api/invoices/${form.id}` : '/api/invoices', {
        method: form.id ? 'PUT' : 'POST',
        body: { studentId: form.studentId, issuedDate: form.issuedDate, dueDate: form.dueDate, status: form.status, items },
      });
      setForm(null);
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function setStatus(inv: Invoice, status: string) {
    try {
      await api(`/api/invoices/${inv.id}`, { method: 'PUT', body: { status } });
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function remove(inv: Invoice) {
    if (!window.confirm(`Supprimer la facture ${inv.invoiceNumber} ?`)) return;
    try {
      await api(`/api/invoices/${inv.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  const formTotal = form ? form.items.reduce((s, it) => s + (Number(it.amount) || 0), 0) : 0;

  return (
    <div>
      <PageHeader title="Factures & Reçus" subtitle="Génération et suivi des factures">
        <Btn onClick={() => setForm(emptyForm())}>+ Nouvelle facture</Btn>
      </PageHeader>

      <ErrorBox message={error} />

      <Card
        title={`${rows.length} facture(s)`}
        right={
          <div class="flex flex-wrap items-center gap-2">
            <SelectInput value={filters.studentId} onChange={(e) => setFilters({ ...filters, studentId: (e.target as HTMLSelectElement).value })} class="!w-56">
              <option value="">Tous les étudiants</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>{s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})</option>
              ))}
            </SelectInput>
            <SelectInput value={filters.status} onChange={(e) => setFilters({ ...filters, status: (e.target as HTMLSelectElement).value })} class="!w-40">
              <option value="">Tous statuts</option>
              {Object.entries(INVOICE_STATUSES).map(([v, l]) => (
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
                <th class={thCls}>N° Facture</th>
                <th class={thCls}>Étudiant</th>
                <th class={thCls}>Émission</th>
                <th class={thCls}>Échéance</th>
                <th class={`${thCls} text-right`}>Total</th>
                <th class={thCls}>Statut</th>
                <th class={`${thCls} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-50">
              {rows.map((inv) => {
                const items = parseItems(inv.items);
                return (
                  <tr key={inv.id} class={rowHover}>
                    <td className={`${tdCls} font-mono text-xs font-medium text-indigo-700`} title={items.map((i) => i.description).join(', ')}>
                      {inv.invoiceNumber}
                    </td>
                    <td className={`${tdCls} font-medium`}>
                      {inv.studentName}
                      <span className="ml-1 text-xs text-slate-400">{inv.studentCode}</span>
                    </td>
                    <td className={tdCls}>{fmtDate(inv.issuedDate)}</td>
                    <td className={tdCls}>{fmtDate(inv.dueDate)}</td>
                    <td className={`${tdCls} text-right font-semibold tabular-nums`}>{fmtMoney(inv.total)}</td>
                    <td className={tdCls}>
                      <select
                        value={inv.status}
                        onChange={(e) => setStatus(inv, (e.target as HTMLSelectElement).value)}
                        class="rounded border border-transparent bg-transparent py-0.5 text-xs font-medium hover:border-slate-300 focus:border-indigo-500 focus:outline-none"
                      >
                        {Object.entries(INVOICE_STATUSES).map(([v, l]) => (
                          <option key={v} value={v}>{l}</option>
                        ))}
                      </select>
                    </td>
                    <td className={`${tdCls} text-right whitespace-nowrap`}>
                      <a href={`/api/invoices/${inv.id}/pdf`} download class={iconBtn} title="Télécharger le document">⤓</a>
                      <button
                        class={iconBtn}
                        title="Modifier"
                        onClick={() =>
                          setForm({
                            id: inv.id,
                            studentId: inv.studentId,
                            issuedDate: inv.issuedDate.slice(0, 10),
                            dueDate: (inv.dueDate || '').slice(0, 10),
                            status: inv.status,
                            items: items.length ? items.map((i) => ({ description: i.description, amount: String(i.amount) })) : [{ description: '', amount: '' }],
                          })
                        }
                      >
                        ✎
                      </button>
                      <button class={iconBtn} title="Supprimer" onClick={() => remove(inv)}>🗑</button>
                    </td>
                  </tr>
                );
              })}
              {!rows.length && <EmptyRow colSpan={7} />}
            </tbody>
          </table>
        </div>
      </Card>

      {form && (
        <Modal wide title={form.id ? 'Modifier la facture' : 'Nouvelle facture'} onClose={() => setForm(null)}>
          <form onSubmit={save} class="grid grid-cols-2 gap-4">
            <Field label="Étudiant" required>
              <SelectInput value={form.studentId} required onChange={(e) => setForm({ ...form, studentId: (e.target as HTMLSelectElement).value })}>
                <option value="">— Choisir un étudiant —</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>{s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Statut">
              <SelectInput value={form.status} onChange={(e) => setForm({ ...form, status: (e.target as HTMLSelectElement).value })}>
                {Object.entries(INVOICE_STATUSES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Date d'émission" required>
              <TextInput type="date" value={form.issuedDate} required max="2999-12-31"
                onInput={(e) => setForm({ ...form, issuedDate: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Échéance">
              <TextInput type="date" value={form.dueDate} max="2999-12-31"
                onInput={(e) => setForm({ ...form, dueDate: (e.target as HTMLInputElement).value })} />
            </Field>

            <div class="col-span-2">
              <div class="mb-1 flex items-center justify-between">
                <span class="text-xs font-medium text-slate-600">Lignes de la facture</span>
                <Btn kind="secondary" type="button" onClick={() => setForm({ ...form, items: [...form.items, { description: '', amount: '' }] })}>
                  + Ligne
                </Btn>
              </div>
              <div class="space-y-2">
                {form.items.map((it, idx) => (
                  <div key={idx} class="flex items-center gap-2">
                    <TextInput
                      placeholder={`Description article ${idx + 1}`}
                      value={it.description}
                      onInput={(e) => {
                        const items = [...form.items];
                        items[idx] = { ...items[idx], description: (e.target as HTMLInputElement).value };
                        setForm({ ...form, items });
                      }}
                    />
                    <TextInput
                      type="number"
                      step="0.001"
                      min="0"
                      placeholder="Montant"
                      class="!w-32"
                      value={it.amount}
                      onInput={(e) => {
                        const items = [...form.items];
                        items[idx] = { ...items[idx], amount: (e.target as HTMLInputElement).value };
                        setForm({ ...form, items });
                      }}
                    />
                    <Btn kind="ghost" type="button" title="Retirer la ligne"
                      onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) })}>
                      ✕
                    </Btn>
                  </div>
                ))}
              </div>
              <div class="mt-2 text-right text-sm font-bold text-slate-800">Total : {fmtMoney(formTotal)}</div>
            </div>

            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setForm(null)}>Annuler</Btn>
              <Btn type="submit">{form.id ? 'Enregistrer' : 'Créer la facture'}</Btn>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
