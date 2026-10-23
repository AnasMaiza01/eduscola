import { formatDate as formatIntlDate, formatNumber } from '../i18n/runtime';

/**
 * Shared value formatters. Numbers and dates follow the INTERFACE language (the i18n runtime's
 * `Intl` formatters): « 1 234,50 DT » / « 10 janv. 2026 » in French, `1,234.50 DT` / `10 Jan 2026`
 * in English.
 *
 * `money` existed as TEN separate copies (ExpensesPage, RegisterPage,
 * InstallmentsPage, FinancesPage, PaymentsPage, TeacherPaymentsPage,
 * TeacherPortalPage, StudentDetailPage, DashboardPage, AnalyticsPage) and they
 * had already drifted: nine rendered `1234.50 DT` while AnalyticsPage rendered
 * `1,235 DT` for the SAME amount. In a finance module that reads as two
 * different figures, so the formatter belongs in one place.
 *
 * The currency is the Tunisian Dinar throughout the product (the fee tables,
 * the PDF receipts and the imported iTeam data are all TND); `price_eur` /
 * `amount_eur` are separately QUOTED prices, never a conversion, so they are
 * formatted with `moneyEur` rather than by swapping a suffix here.
 */

/** `1234.5` → `"1 234,50 DT"` (grouping and decimal mark of the interface language). */
export function money(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} DT`;
}

/** Same, for the separately-quoted euro prices (international students). */
export function moneyEur(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

/**
 * Compact form for dashboard tiles and chart axes, where two decimals on a
 * six-figure total is noise. Deliberately a SEPARATE function rather than a
 * flag, so a caller cannot accidentally render a rounded figure on an invoice.
 */
export function moneyCompact(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${formatNumber(n, { maximumFractionDigits: 0 })} DT`;
}

/** A plain number with thousands separators (student counts, hours, …). */
export function count(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  return formatNumber(n);
}

/** A mark out of 20, the scale every grade in this app uses. */
export function mark(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(2)}/20`;
}

/**
 * `2026-01-10T…` → `10 Jan 2026` / `10 janv. 2026`. Bare `toLocaleDateString()` (10 call
 * sites) produced `1/10/2026`, which is ambiguous between the app's English and
 * French audiences — day-first vs month-first silently swap meaning; a named month is not.
 */
export function formatDate(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '—';
  return formatIntlDate(d, { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Date + time, for audit trails and timestamps. */
export function formatDateTime(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '—';
  return `${formatIntlDate(d, { day: '2-digit', month: 'short', year: 'numeric' })} ${formatIntlDate(d, { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * A stored date as JJ/MM/AAAA — the form the school reads (feedback #489). Takes the
 * date part of an ISO string as written (no Date parsing, so no timezone can shift a
 * birth date by a day); anything that is not YYYY-MM-DD comes back unchanged.
 */
export function formatDateFr(value: unknown): string {
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value == null ? '' : String(value);
}
