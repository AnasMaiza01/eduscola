import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Dashboard } from './components/Dashboard';
import { Fees } from './components/Fees';
import { Payments } from './components/Payments';
import { Invoices } from './components/Invoices';
import { Scholarships } from './components/Scholarships';
import { Reports } from './components/Reports';
import { Payroll } from './components/Payroll';
import { Expenses } from './components/Expenses';
import { Templates } from './components/Templates';

const TABS: Array<{ id: string; label: string; icon: string; view: ComponentChildren }> = [
  { id: 'dashboard', label: 'Tableau de bord', icon: '▦', view: <Dashboard /> },
  { id: 'fees', label: 'Frais de scolarité', icon: '◈', view: <Fees /> },
  { id: 'payments', label: 'Paiements', icon: '❖', view: <Payments /> },
  { id: 'invoices', label: 'Factures & Reçus', icon: '▤', view: <Invoices /> },
  { id: 'scholarships', label: 'Bourses', icon: '✦', view: <Scholarships /> },
  { id: 'reports', label: 'Rapports financiers', icon: '◑', view: <Reports /> },
  { id: 'payroll', label: 'Horaire enseignants', icon: '☰', view: <Payroll /> },
  { id: 'expenses', label: 'Dépenses', icon: '▣', view: <Expenses /> },
  { id: 'templates', label: 'Modèles', icon: '⛁', view: <Templates /> },
];

export function App() {
  const [tab, setTab] = useState('dashboard');
  const active = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div class="min-h-screen bg-slate-100 text-slate-900">
      <header class="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div class="mx-auto max-w-7xl px-4">
          <div class="flex items-center justify-between py-3">
            <div class="flex items-center gap-2.5">
              <div class="grid h-9 w-9 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-sm font-black text-white shadow">
                ₣
              </div>
              <div>
                <h1 class="text-base font-bold leading-tight">Finances</h1>
                <p class="text-xs leading-tight text-slate-400">Gestion financière scolaire</p>
              </div>
            </div>
            <span class="hidden rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20 sm:inline">
              Application locale
            </span>
          </div>
          <nav class="-mb-px flex gap-1 overflow-x-auto pb-0.5">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                class={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition ${
                  tab === t.id
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
                }`}
              >
                <span class="mr-1.5 text-xs opacity-70">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main class="mx-auto max-w-7xl px-4 py-6">{active.view}</main>
      <footer class="py-6 text-center text-xs text-slate-400">
        Finances — application autonome · documents générés via le moteur de modèles EduScola
      </footer>
    </div>
  );
}
