import { useEffect, useState } from 'preact/hooks';
import { api, qs } from '../api';
import { METHOD_LABELS, PAY_STATUS, fmtDate, fmtMoney, label, todayIso } from '../format';
import type { Balance, Payment, Student } from '../types';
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

interface PayForm {
  id?: string;
  studentId: string;
  studentFeeId: string;
  amount: string;
  method: string;
  reference: string;
  date: string;
  status: string;
}

const emptyForm = (): PayForm => ({
  studentId: '',
  studentFeeId: '',
  amount: '',
  method: 'cash',
  reference: '',
  date: todayIso(),
  status: 'completed',
});

export function Payments() {
  const [rows, setRows] = useState<Payment[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [form, setForm] = useState<PayForm | null>(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ studentId: '', method: '', status: '', from: '', to: '' });

  useEffect(() => {
    api<Student[]>('/api/students').then(setStudents).catch(() => undefined);
  }, []);

  async function load() {
    try {
      setRows(
        await api<Payment[]>(
          `/api/payments${qs({ ...filters })}`,
        ),
      );
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }
  useEffect(() => { load(); }, [filters]);

  function pickStudent(id: string) {
    setForm((f) => (f ? { ...f, studentId: id, studentFeeId: '', amount: '' } : f));
    setBalance(null);
    if (!id) return;
    api<Balance>(`/api/students/${id}/balance`)
      .then(setBalance)
      .catch(() => setBalance(null));
  }

  function pickFee(feeId: string) {
    const fee = balance?.fees.find((f) => f.feeId === feeId);
    setForm((f) => (f ? { ...f, studentFeeId: feeId, amount: fee && !f.id ? String(fee.remaining) : f.amount } : f));
  }

  async function save(e: Event) {
    e.preventDefault();
    if (!form) return;
    try {
      await api(form.id ? `/api/payments/${form.id}` : '/api/payments', {
        method: form.id ? 'PUT' : 'POST',
        body: {
          studentId: form.studentId,
          studentFeeId: form.studentFeeId || null,
          amount: Number(form.amount),
          method: form.method,
          reference: form.reference,
          date: form.date,
          status: form.status,
        },
      });
      setForm(null);
      if (balance?.student.id === form.studentId) pickStudentRefreshOnly(form.studentId);
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  function pickStudentRefreshOnly(id: string) {
    api<Balance>(`/api/students/${id}/balance`).then(setBalance).catch(() => undefined);
  }

  async function remove(p: Payment) {
    if (!window.confirm(`Supprimer le paiement ${p.receiptNumber} (${fmtMoney(p.amount)}) ?`)) return;
    try {
      await api(`/api/payments/${p.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errText(err));
    }
  }

  const total = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <div>
      <PageHeader title="Paiements" subtitle="Enregistrement et suivi des encaissements étudiants">
        <Btn onClick={() => { setForm(emptyForm()); setBalance(null); }}>+ Nouveau paiement</Btn>
      </PageHeader>

      <ErrorBox message={error} />

      <Card
        title={`${rows.length} paiement(s) — total ${fmtMoney(total)}`}
        right={
          <div class="flex flex-wrap items-center gap-2">
            <SelectInput value={filters.studentId} onChange={(e) => setFilters({ ...filters, studentId: (e.target as HTMLSelectElement).value })} class="!w-56">
              <option value="">Tous les étudiants</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>{s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})</option>
              ))}
            </SelectInput>
            <SelectInput value={filters.method} onChange={(e) => setFilters({ ...filters, method: (e.target as HTMLSelectElement).value })} class="!w-40">
              <option value="">Tous modes</option>
              {Object.entries(METHOD_LABELS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectInput>
            <SelectInput value={filters.status} onChange={(e) => setFilters({ ...filters, status: (e.target as HTMLSelectElement).value })} class="!w-36">
              <option value="">Tous statuts</option>
              {Object.entries(PAY_STATUS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectInput>
            <TextInput type="date" value={filters.from} title="Du" onChange={(e) => setFilters({ ...filters, from: (e.target as HTMLInputElement).value })} class="!w-36" />
            <TextInput type="date" value={filters.to} title="Au" onChange={(e) => setFilters({ ...filters, to: (e.target as HTMLInputElement).value })} class="!w-36" />
          </div>
        }
      >
        <div class="overflow-x-auto">
          <table class="w-full">
            <thead class="border-b border-slate-100 bg-slate-50/60">
              <tr>
                <th class={thCls}>N° Reçu</th>
                <th class={thCls}>Date</th>
                <th class={thCls}>Étudiant</th>
                <th class={thCls}>Mode</th>
                <th class={thCls}>Référence</th>
                <th class={thCls}>Affectation</th>
                <th class={`${thCls} text-right`}>Montant</th>
                <th class={thCls}>Statut</th>
                <th class={`${thCls} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-50">
              {rows.map((p) => (
                <tr key={p.id} class={rowHover}>
                  <td className={`${tdCls} font-mono text-xs font-medium text-indigo-700`}>{p.receiptNumber}</td>
                  <td className={tdCls}>{fmtDate(p.date)}</td>
                  <td className={`${tdCls} font-medium`}>
                    {p.studentName}
                    <span className="ml-1 text-xs text-slate-400">{p.studentCode}</span>
                  </td>
                  <td className={tdCls}>{label(METHOD_LABELS, p.method)}</td>
                  <td className={`${tdCls} text-slate-500`}>{p.reference || '—'}</td>
                  <td className={tdCls}>
                    {p.allocated ? (
                      <span class="text-xs text-emerald-600">sur frais</span>
                    ) : (
                      <span class="text-xs text-slate-400">acompte</span>
                    )}
                  </td>
                  <td className={`${tdCls} text-right font-semibold tabular-nums`}>{fmtMoney(p.amount)}</td>
                  <td className={tdCls}>
                    <Badge value={p.status} label={label(PAY_STATUS, p.status)} />
                  </td>
                  <td className={`${tdCls} text-right whitespace-nowrap`}>
                    <a href={`/api/payments/${p.id}/receipt`} download class={iconBtn} title="Télécharger le reçu">⤓</a>
                    <button
                      class={iconBtn}
                      title="Modifier"
                      onClick={() => {
                        setForm({
                          id: p.id,
                          studentId: p.studentId,
                          studentFeeId: p.studentFeeId ?? '',
                          amount: String(p.amount),
                          method: p.method,
                          reference: p.reference ?? '',
                          date: p.date.slice(0, 10),
                          status: p.status,
                        });
                        pickStudentRefreshOnly(p.studentId);
                      }}
                    >
                      ✎
                    </button>
                    <button class={iconBtn} title="Supprimer" onClick={() => remove(p)}>🗑</button>
                  </td>
                </tr>
              ))}
              {!rows.length && <EmptyRow colSpan={9} />}
            </tbody>
          </table>
        </div>
      </Card>

      {form && (
        <Modal title={form.id ? 'Modifier le paiement' : 'Nouveau paiement'} onClose={() => setForm(null)}>
          <form onSubmit={save} class="grid grid-cols-2 gap-4">
            <div class="col-span-2">
              <Field label="Étudiant" required>
                <SelectInput value={form.studentId} required onChange={(e) => pickStudent((e.target as HTMLSelectElement).value)}>
                  <option value="">— Choisir un étudiant —</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>{s.fullName ?? `${s.firstName} ${s.lastName}`} ({s.code})</option>
                  ))}
                </SelectInput>
              </Field>
            </div>

            {balance && (
              <div class="col-span-2 grid grid-cols-4 gap-2 rounded-lg border border-indigo-100 bg-indigo-50/50 px-3 py-2 text-center">
                <div>
                  <div class="text-[10px] uppercase text-slate-500">Frais dus</div>
                  <div class="text-xs font-semibold">{fmtMoney(balance.feesTotal)}</div>
                </div>
                <div>
                  <div class="text-[10px] uppercase text-slate-500">Acomptes</div>
                  <div class="text-xs font-semibold">{fmtMoney(balance.unallocatedPayments)}</div>
                </div>
                <div>
                  <div class="text-[10px] uppercase text-slate-500">Bourses</div>
                  <div class="text-xs font-semibold">{fmtMoney(balance.scholarshipDiscount)}</div>
                </div>
                <div>
                  <div class="text-[10px] uppercase text-slate-500">Reste à payer</div>
                  <div class="text-xs font-bold text-rose-600">{fmtMoney(balance.outstanding)}</div>
                </div>
              </div>
            )}

            <div class="col-span-2">
              <Field label="Affecter à un frais" hint="Laisser vide pour un acompte non affecté. Le statut du frais est mis à jour automatiquement.">
                <SelectInput value={form.studentFeeId} disabled={!balance} onChange={(e) => pickFee((e.target as HTMLSelectElement).value)}>
                  <option value="">— Acompte (sans affectation) —</option>
                  {(balance?.fees ?? []).map((f) => (
                    <option key={f.feeId} value={f.feeId}>
                      {f.feeName} — reste {fmtMoney(f.remaining)}
                    </option>
                  ))}
                </SelectInput>
              </Field>
            </div>

            <Field label="Montant (DT)" required>
              <TextInput type="number" step="0.001" min="0.001" value={form.amount} required
                onInput={(e) => setForm({ ...form!, amount: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Mode de règlement" required>
              <SelectInput value={form.method} onChange={(e) => setForm({ ...form!, method: (e.target as HTMLSelectElement).value })}>
                {Object.entries(METHOD_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Date" required>
              <TextInput type="date" value={form.date} required max="2999-12-31"
                onInput={(e) => setForm({ ...form!, date: (e.target as HTMLInputElement).value })} />
            </Field>
            <Field label="Statut">
              <SelectInput value={form.status} onChange={(e) => setForm({ ...form!, status: (e.target as HTMLSelectElement).value })}>
                {Object.entries(PAY_STATUS).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </SelectInput>
            </Field>
            <div class="col-span-2">
              <Field label="Référence" hint="N° chèque, référence virement, code transaction…">
                <TextInput value={form.reference} placeholder="ex : CHQ-784512"
                  onInput={(e) => setForm({ ...form!, reference: (e.target as HTMLInputElement).value })} />
              </Field>
            </div>
            <div class="col-span-2 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Btn kind="secondary" type="button" onClick={() => setForm(null)}>Annuler</Btn>
              <Btn type="submit">{form.id ? 'Enregistrer' : 'Encaisser'}</Btn>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
