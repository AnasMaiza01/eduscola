import { useState } from 'preact/hooks';
import { api } from '../api';
import {
  EXPENSE_CATEGORIES,
  METHOD_LABELS,
  fmtDate,
  fmtMoney,
  label,
  todayIso,
  yearStartIso,
} from '../format';
import type { ExpenseReport, IncomeReport } from '../types';
import {
  BarChart,
  Card,
  EmptyRow,
  ErrorBox,
  HBars,
  Loading,
  PageHeader,
  SelectInput,
  StatCard,
  TextInput,
  rowHover,
  tdCls,
  thCls,
  useData,
} from '../ui';

const toPairs = (obj: Record<string, number>): Array<{ label: string; value: number }> =>
  Object.entries(obj)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, value]) => ({ label, value }));

export function Reports() {
  const [from, setFrom] = useState(yearStartIso());
  const [to, setTo] = useState(todayIso());
  const [method, setMethod] = useState('');
  const [category, setCategory] = useState('');

  const income = useData<IncomeReport>(
    () => api<IncomeReport>(`/api/reports/income?from=${from}&to=${to}${method ? `&method=${method}` : ''}`),
    [from, to, method],
  );
  const expenses = useData<ExpenseReport>(
    () => api<ExpenseReport>(`/api/reports/expenses?from=${from}&to=${to}${category ? `&category=${category}` : ''}`),
    [from, to, category],
  );

  const net = (income.data?.total ?? 0) - (expenses.data?.total ?? 0);
  const methodTotal = income.data ? Math.max(1, Object.values(income.data.byMethod).reduce((s, v) => s + v, 0)) : 1;
  const categoryTotal = expenses.data ? Math.max(1, Object.values(expenses.data.byCategory).reduce((s, v) => s + v, 0)) : 1;

  return (
    <div>
      <PageHeader title="Rapports financiers" subtitle="Recettes, dépenses et résultat sur la période sélectionnée" />

      <div class="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <span class="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Période</span>
        <TextInput type="date" value={from} onChange={(e) => setFrom((e.target as HTMLInputElement).value)} class="!w-40" />
        <span class="text-slate-400">→</span>
        <TextInput type="date" value={to} onChange={(e) => setTo((e.target as HTMLInputElement).value)} class="!w-40" />
        <span class="mx-2 h-5 w-px bg-slate-200" />
        <SelectInput value={method} onChange={(e) => setMethod((e.target as HTMLSelectElement).value)} class="!w-44" title="Filtrer les recettes par mode">
          <option value="">Tous modes de recette</option>
          {Object.entries(METHOD_LABELS).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </SelectInput>
        <SelectInput value={category} onChange={(e) => setCategory((e.target as HTMLSelectElement).value)} class="!w-44" title="Filtrer les dépenses par catégorie">
          <option value="">Toutes catégories</option>
          {Object.entries(EXPENSE_CATEGORIES).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </SelectInput>
      </div>

      {(income.error || expenses.error) && <ErrorBox message={income.error || expenses.error} />}

      {income.loading && !income.data || expenses.loading && !expenses.data ? (
        <Loading />
      ) : (
        <div class="space-y-6">
          <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Recettes" value={fmtMoney(income.data?.total ?? 0)} sub={`${income.data?.count ?? 0} paiement(s)`} tone="emerald" />
            <StatCard label="Dépenses" value={fmtMoney(expenses.data?.total ?? 0)} sub={`${expenses.data?.count ?? 0} dépense(s)`} tone="rose" />
            <StatCard
              label="Résultat net"
              value={fmtMoney(net)}
              sub={net >= 0 ? 'excédent' : 'déficit'}
              tone={net >= 0 ? 'indigo' : 'rose'}
            />
            <StatCard
              label="Moyenne / encaissement"
              value={fmtMoney(income.data?.count ? (income.data.total ?? 0) / income.data.count : 0)}
              sub="recettes"
            />
          </div>

          {/* -------- income -------- */}
          <Card title={`Recettes — ${fmtDate(from)} au ${fmtDate(to)}`}>
            <div class="grid gap-6 lg:grid-cols-2">
              <div>
                <h3 class="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Encaissements par jour</h3>
                <BarChart data={toPairs(income.data?.byDate ?? {})} color="bg-emerald-500" />
              </div>
              <div>
                <h3 class="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Répartition par mode de règlement</h3>
                <HBars
                  items={Object.entries(income.data?.byMethod ?? {}).map(([k, v]) => ({ label: label(METHOD_LABELS, k), value: v }))}
                  total={methodTotal}
                  colorClass="bg-emerald-500"
                  fmt={fmtMoney}
                />
              </div>
            </div>
            <details class="mt-4">
              <summary class="cursor-pointer text-sm font-medium text-indigo-600 hover:text-indigo-800">
                Détail des encaissements ({income.data?.rows.length ?? 0})
              </summary>
              <div class="mt-3 overflow-x-auto">
                <table class="w-full">
                  <thead class="border-b border-slate-100 bg-slate-50/60">
                    <tr>
                      <th class={thCls}>N° Reçu</th>
                      <th class={thCls}>Date</th>
                      <th class={thCls}>Étudiant</th>
                      <th class={thCls}>Mode</th>
                      <th className={`${thCls} text-right`}>Montant</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-50">
                    {(income.data?.rows ?? []).map((r) => (
                      <tr key={r.id} class={rowHover}>
                        <td className={`${tdCls} font-mono text-xs`}>{r.receiptNumber}</td>
                        <td className={tdCls}>{fmtDate(r.date)}</td>
                        <td className={tdCls}>{r.studentName}</td>
                        <td className={tdCls}>{label(METHOD_LABELS, r.method)}</td>
                        <td className={`${tdCls} text-right font-semibold tabular-nums text-emerald-600`}>{fmtMoney(r.amount)}</td>
                      </tr>
                    ))}
                    {!income.data?.rows.length && <EmptyRow colSpan={5} />}
                  </tbody>
                </table>
              </div>
            </details>
          </Card>

          {/* -------- expenses -------- */}
          <Card title={`Dépenses — ${fmtDate(from)} au ${fmtDate(to)}`}>
            <div class="grid gap-6 lg:grid-cols-2">
              <div>
                <h3 class="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Sorties par jour</h3>
                <BarChart data={toPairs(expenses.data?.byDate ?? {})} color="bg-rose-500" />
              </div>
              <div>
                <h3 class="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Répartition par catégorie</h3>
                <HBars
                  items={Object.entries(expenses.data?.byCategory ?? {}).map(([k, v]) => ({ label: label(EXPENSE_CATEGORIES, k), value: v }))}
                  total={categoryTotal}
                  colorClass="bg-rose-500"
                  fmt={fmtMoney}
                />
              </div>
            </div>
            <details class="mt-4">
              <summary class="cursor-pointer text-sm font-medium text-indigo-600 hover:text-indigo-800">
                Détail des dépenses ({expenses.data?.rows.length ?? 0})
              </summary>
              <div class="mt-3 overflow-x-auto">
                <table class="w-full">
                  <thead class="border-b border-slate-100 bg-slate-50/60">
                    <tr>
                      <th class={thCls}>Date</th>
                      <th class={thCls}>Description</th>
                      <th class={thCls}>Catégorie</th>
                      <th class={thCls}>Mode</th>
                      <th className={`${thCls} text-right`}>Montant</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-50">
                    {(expenses.data?.rows ?? []).map((r) => (
                      <tr key={r.id} class={rowHover}>
                        <td className={tdCls}>{fmtDate(r.date)}</td>
                        <td className={tdCls}>{r.description}</td>
                        <td className={tdCls}>{label(EXPENSE_CATEGORIES, r.category)}</td>
                        <td className={tdCls}>{label(METHOD_LABELS, r.paymentMethod)}</td>
                        <td className={`${tdCls} text-right font-semibold tabular-nums text-rose-600`}>{fmtMoney(r.amount)}</td>
                      </tr>
                    ))}
                    {!expenses.data?.rows.length && <EmptyRow colSpan={5} />}
                  </tbody>
                </table>
              </div>
            </details>
          </Card>
        </div>
      )}
    </div>
  );
}
