const nf = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export const fmtMoney = (n: number | null | undefined): string => (n == null ? '—' : `${nf.format(n)} DT`);

export const fmtNum = (n: number): string =>
  new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n);

export const fmtDate = (d: string | null | undefined): string => {
  if (!d) return '—';
  const iso = d.slice(0, 10);
  const [y, m, day] = iso.split('-');
  return y && m && day ? `${day}/${m}/${y}` : iso;
};

export const todayIso = (): string => new Date().toISOString().slice(0, 10);
export const yearStartIso = (): string => `${new Date().getFullYear()}-01-01`;

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Espèces',
  bank_transfer: 'Virement',
  check: 'Chèque',
  western_union: 'Western Union',
  mobile_money: 'Mobile Money',
  online: 'En ligne',
};

export const FEE_TYPES: Record<string, string> = {
  registration: 'Inscription',
  tuition: 'Scolarité',
  lab: 'Laboratoire',
  library: 'Bibliothèque',
  other: 'Autre',
};

export const EXPENSE_CATEGORIES: Record<string, string> = {
  salaries: 'Salaires',
  supplies: 'Fournitures',
  services: 'Services',
  utilities: 'Charges',
  rent: 'Loyer',
  maintenance: 'Maintenance',
  other: 'Autre',
};

export const SCHOLARSHIP_TYPES: Record<string, string> = {
  full: 'Complète',
  partial: 'Partielle',
  merit: 'Mérite',
  need: 'Besoin',
  external: 'Externe',
};

export const INVOICE_STATUSES: Record<string, string> = {
  draft: 'Brouillon',
  sent: 'Envoyée',
  paid: 'Payée',
  overdue: 'En retard',
};

export const FEE_STATUS: Record<string, string> = {
  pending: 'En attente',
  paid: 'Payé',
  overdue: 'En retard',
  cancelled: 'Annulé',
};

export const PAY_STATUS: Record<string, string> = {
  pending: 'En attente',
  completed: 'Complété',
  failed: 'Échoué',
};

export const STUDENT_STATUS: Record<string, string> = {
  active: 'Actif',
  graduated: 'Diplômé',
  dropped_out: 'Abandon',
};

export const SCHOLARSHIP_STATUS: Record<string, string> = {
  active: 'Active',
  expired: 'Expirée',
  cancelled: 'Annulée',
};

export const label = (map: Record<string, string>, key: string | null | undefined): string =>
  (key != null && map[key]) || key || '—';

export const parseItems = (
  items: Array<{ description: string; amount: number }> | string,
): Array<{ description: string; amount: number }> =>
  typeof items === 'string' ? (JSON.parse(items) as Array<{ description: string; amount: number }>) : items;
