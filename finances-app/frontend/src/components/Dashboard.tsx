import { api } from '../api';
import { fmtDate, fmtMoney } from '../format';
import type { SummaryReport } from '../types';
import { Card, ErrorBox, Loading, PageHeader, StatCard, tdCls, thCls, useData, rowHover, Badge } from '../ui';

export function Dashboard() {
  const { data, error, loading } = useData<SummaryReport>(() => api('/api/reports/summary'), []);

  return (
    <div>
      <PageHeader title="Tableau de bord" subtitle="Vue d'ensemble de la situation financière" />
      <ErrorBox message={error} />
      {loading && !data ? (
        <Loading />
      ) : data ? (
        <div class="space-y-6">
          <div class="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Recettes encaissées" value={fmtMoney(data.income)} sub={`${data.incomeCount} paiement(s)`} tone="emerald" />
            <StatCard label="Dépenses" value={fmtMoney(data.expenses)} sub={`${data.expensesCount} dépense(s)`} tone="rose" />
            <StatCard
              label="Solde net"
              value={fmtMoney(data.net)}
              sub={data.net >= 0 ? 'excédent' : 'déficit'}
              tone={data.net >= 0 ? 'indigo' : 'rose'}
            />
            <StatCard label="Impayés étudiants" value={fmtMoney(data.outstanding)} sub="restant à recouvrer" tone="amber" />
          </div>

          <div class="grid grid-cols-3 gap-4">
            <Card>
              <div class="text-center">
                <div class="text-3xl font-bold text-slate-800">{data.students}</div>
                <div class="mt-1 text-xs text-slate-500">Étudiants</div>
              </div>
            </Card>
            <Card>
              <div class="text-center">
                <div class="text-3xl font-bold text-slate-800">{data.teachers}</div>
                <div class="mt-1 text-xs text-slate-500">Enseignants</div>
              </div>
            </Card>
            <Card>
              <div class="text-center">
                <div class="text-3xl font-bold text-slate-800">{data.activeScholarships}</div>
                <div class="mt-1 text-xs text-slate-500">Bourses actives</div>
              </div>
            </Card>
          </div>

          <Card title="Transactions récentes">
            <div class="overflow-x-auto">
              <table class="w-full">
                <thead class="border-b border-slate-100 bg-slate-50/60">
                  <tr>
                    <th class={thCls}>Date</th>
                    <th class={thCls}>Libellé</th>
                    <th class={thCls}>Type</th>
                    <th class={thCls}>Référence</th>
                    <th class={`${thCls} text-right`}>Montant</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-50">
                  {data.recentTransactions.map((t) => (
                    <tr key={t.kind + t.id} class={rowHover}>
                      <td class={tdCls}>{fmtDate(t.date)}</td>
                      <td class={`${tdCls} font-medium`}>{t.label}</td>
                      <td class={tdCls}>
                        <Badge value={t.kind} label={t.kind === 'payment' ? 'Paiement' : 'Dépense'} />
                      </td>
                      <td class={`${tdCls} text-slate-400`}>{t.receiptNumber ?? '—'}</td>
                      <td class={`${tdCls} text-right font-semibold tabular-nums ${t.kind === 'payment' ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {t.kind === 'payment' ? '+' : '−'}
                        {fmtMoney(t.amount)}
                      </td>
                    </tr>
                  ))}
                  {!data.recentTransactions.length && (
                    <tr>
                      <td colSpan={5} class="py-8 text-center text-sm text-slate-400">
                        Aucune transaction
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
