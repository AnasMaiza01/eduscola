import { useEffect, useState } from 'preact/hooks';
import { api, qs } from '../api';
import { EXPENSE_CATEGORIES, METHOD_LABELS, fmtDate, fmtMoney, label, todayIso } from '../format';
import type { Expense } from '../types';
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

interface Form {
  id?: string;
  category: string;
  description: string;
  amount: string;
  date: string;
  paymentMethod: string;
  reference: string;
  receiptUrl: string;
}

const emptyForm = (): Form => ({
  category: 'other',
  description: '',
  amount: '',
  date: todayIso(),
  paymentMethod: 'cash',
  reference: '',
  receiptUrl: '',
});

export function Expenses() {
  const [rows, setRows] = useState<Expense[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ category: '', paymentMethod: '', from: '', to: '' });

  async function load() {
    try {
      setRows(await api<Expense[]>(`/api/expenses${qs({ ...filters })}`));
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }
  useEffect(() => {
    load();
  }, [filters]);

  async function save(e: Event) {
    e.preventDefault();
    if (!form) return;
    try {
      await api(form.id ? `/api/expenses/${form.id}` : '/api/expenses', {
        method: form.id ? 'PUT' : 'POST',
        body: {
          category: form.category,
          description: form.description,
          amount: Number(form.amount),
          date: form.date,
          paymentMethod: form.paymentMethod,
          reference: form.reference,
          receiptUrl: form.receiptUrl,
        },
      });
      setForm(null);
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  async function remove(x: Expense) {
    if (!window.confirm(`Supprimer la dépense « ${x.description} » ?`)) return;
    try {
      await api(`/api/expenses/${x.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  const total = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <div>
      <PageHeader title="Dépenses" subtitle="Charges et sorties d'argent de l'établissement">
        <Btn onClick={() => setForm(emptyForm())}>+ Nouvelle dépense</Btn>
      </PageHeader>

      <ErrorBox message={error} />

      <Card
        title={`${rows.length} dépense(s) — total ${fmtMoney(total)}`}
        right={
          <div class="flex flex-wrap items-center gap-2">
            <SelectInput value={filters.category} onChange={(e) => setFilters({ ...filters, category: (e.target as HTMLSelectElement).value })} class="!w-40">
              <option value="">Toutes catégories</option>
              {Object.entries(EXPENSE_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectInput>
            <SelectInput value={filters.paymentMethod} onChange={(e) => setFilters({ ...filters, paymentMethod: (e.target as HTMLSelectElement).value })} class="!w-36">
              <option value="">Tous modes</option>
              {['cash', 'bank_transfer', 'check'].map((v) => (
                <option key={v} value={v}>{label(METHOD_LABELS, v)}</option>
              ))}
            </SelectInput>
            <TextInput type="date" title="Du" value={filters.from} onChange={(e) => setFilters({ ...filters, from: (e.target as HTMLInputElement).value })} class="!w-36" />
            <TextInput type="date" title="Au" value={filters.to} onChange={(e) => setFilters({ ...filters, to: (e.target as HTMLInputElement).value })} class="!w-36" />
          </div>
        }
      >
        <div class="overflow-x-auto">
          <table class="w-full">
            <thead class="border-b border-slate-100 bg-slate-50/60">
              <tr>
                <th class={thCls}>Date</th>
                <th class={thCls}>Description</th>
                <th class={thCls}>Catégorie</th>
                <th class={thCls}>Mode</th>
                <th class={thCls}>Référence</th>
                <th className={`${thCls} text-right`}>Montant</th>
                <th className={`${thCls} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-50">
              {rows.map((x) => (
                <tr key={x.id} class={rowHover}>
                  <td className={tdCls}>{fmtDate(x.date)}</td>
                  <td className={`${tdCls} font-medium`}>{x.description}</td>
                  <td className={tdCls}>{label(EXPENSE_CATEGORIES, x.category)}</td>
                  <td className={tdCls}>{label(METHOD_LABELS, x.paymentMethod)}</td>
                  <td className={`${tdCls} text-slate-500`}>{x.reference || '—'}</td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums text-rose-600`}>{fmtMoney(x.amount)}</td>
                  <td className={`${tdCls} text-right whitespace-nowrap`}>
                    <button
                      class={iconBtn}
                      title="Modifier"
                      onClick={() =>
                        setForm({
                          id: x.id,
                          category: x.category,
                          description: x.description,
                          amount: String(x.amount),
                          date: x.date.slice(0, 10),
                          paymentMethod: x.paymentMethod,
                          reference: x.reference ?? '',
                          receiptUrl: x.receiptUrl ?? '',
                        })
                      }
                    >
                      ✎
                    </button>
                    <button class={iconBtn} title="Supprimer" onClick={() => remove(x)}>🗑</button>
                  </td>
                </tr>
              ))}
              {!rows.length && <EmptyRow colSpan={7} />}
            </tbody>
          </table>
        </div>
      </Card>

      {form && (
        <Modal title={form.id ? 'Modifier la dépense' : 'Nouvelle dépense'} onClose={() => setForm(null)}>
          <form onSubmit={save} class="grid grid-cols-2 gap-4">
            <div class="col-span-2">
              <Field label="Description" required>
                <TextInput value={form.description} required placeholder="ex : Salaires administration octobre"
                  onInput={(e) => setForm({ ...form, description: (e.target as HTMLInputElement).value })} />
              </Field>
            </div>
            <Field label="Catégorie">
              <SelectInput value={form.category} onChange={(e) => setForm({ ...form, category: (e.target as HTMLSelectElement).value })}>
                {Object.entries(EXPENSE_CATEGORIES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Montant (DT)" required>
              <TextInput type="number" step="0.001" min="0.001" value={form.amount} required
                onInput={(e) => setForm({ ...form, amount: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Date" required>
              <TextInput type="date" value={form.date} required max="2999-12-31"
                onInput={(e) => setForm({ ...form, date: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Mode de règlement">
              <SelectInput value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: (e.target as HTMLSelectElement).value })}>
                {['cash', 'bank_transfer', 'check'].map((v) => (
                  <option key={v} value={v}>{label(METHOD_LABELS, v)}</option>
                ))}
              </SelectInput>
            </Field>
            <div class="col-span-2">
              <Field label="Référence" hint="N° pièce, chèque ou facture fournisseur.">
                <TextInput value={form.reference}
                  onInput={(e) => setForm({ ...form, reference: (e.target as HTMLInputElement).value })} />
              </Field>
            </div>
            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setForm(null)}>Annuler</Btn>
              <Btn type="submit">{form.id ? 'Enregistrer' : 'Enregistrer la dépense'}</Btn>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
