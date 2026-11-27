import { useEffect, useMemo, useState } from 'react';
import { intlLocaleOf, type Lang } from '../i18n/config';

/**
 * Locale-aware formatters for the Statistics module (Intl, per UI language).
 *
 * Deliberately separate from utils/format.ts: that file's `money()` renders
 * `en-US` grouping on every page, and changing it would move every invoice,
 * receipt and balance in the product at once. Here a figure follows the
 * selected language — `1 234,50 DT` in French, `1,234.50 DT` in English — and
 * keeps the product's "DT" suffix rather than Intl's "TND" currency code.
 *
 * Formatting only: values arrive from the API as plain numbers and are never
 * rounded before display.
 */
export interface StatsFormatters {
  int: (n: number) => string;
  decimal: (n: number, digits?: number) => string;
  /** 0.8 → "80 %" / "80%". */
  percent: (ratio: number, digits?: number) => string;
  /** −0.107 → "−10,7 %" / "−10.7%", with an explicit + for growth. */
  signedPercent: (ratio: number) => string;
  money: (n: number) => string;
  moneyCompact: (n: number) => string;
  /** 'YYYY-MM' → "oct. 2025" / "Oct 2025". */
  month: (ym: string) => string;
}

export function makeStatsFormatters(lang: Lang): StatsFormatters {
  const locale = intlLocaleOf(lang);
  const intF = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const dec = (digits: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const pct = (digits: number, sign = false) =>
    new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits, ...(sign ? { signDisplay: 'exceptZero' as const } : {}) });
  const moneyF = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const monthF = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' });
  return {
    int: (n) => intF.format(n),
    decimal: (n, digits = 2) => dec(digits).format(n),
    percent: (r, digits = 0) => pct(digits).format(r),
    signedPercent: (r) => pct(1, true).format(r),
    money: (n) => `${moneyF.format(n)} DT`,
    moneyCompact: (n) => `${intF.format(n)} DT`,
    month: (ym) => {
      const [y, m] = ym.split('-').map(Number);
      return y && m ? monthF.format(new Date(y, m - 1, 1)) : ym;
    },
  };
}

export function useStatsFormatters(lang: Lang): StatsFormatters {
  return useMemo(() => makeStatsFormatters(lang), [lang]);
}

export interface ChartColors {
  primary: string;
  primarySoft: string;
  secondary: string;
  positive: string;
  negative: string;
  neutral: string;
  grid: string;
  axis: string;
  tooltipBg: string;
  tooltipBorder: string;
  /** Categorical series, brand first. */
  palette: string[];
}

function readColors(): ChartColors {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const v = (name: string, fallback: string) => {
    const raw = css.getPropertyValue(name).trim();
    return raw ? `rgb(${raw})` : fallback;
  };
  const dark = root.classList.contains('dark');
  const primary = v('--brand-600', 'rgb(10 102 224)');
  const brand400 = v('--brand-400', 'rgb(39 212 143)');
  const secondary = v('--accent-500', 'rgb(20 184 166)');
  return {
    primary: dark ? brand400 : primary,
    primarySoft: v(dark ? '--brand-700' : '--brand-200', 'rgb(163 243 206)'),
    secondary,
    positive: dark ? 'rgb(52 211 153)' : 'rgb(5 150 105)',
    negative: dark ? 'rgb(248 113 113)' : 'rgb(220 38 38)',
    neutral: dark ? 'rgb(100 116 139)' : 'rgb(148 163 184)',
    grid: dark ? 'rgba(148,163,184,0.15)' : 'rgba(148,163,184,0.3)',
    axis: dark ? 'rgb(148 163 184)' : 'rgb(100 116 139)',
    tooltipBg: dark ? 'rgb(15 23 42)' : 'rgb(255 255 255)',
    tooltipBorder: dark ? 'rgb(51 65 85)' : 'rgb(226 232 240)',
    // Emerald used to sit fourth; beside a green primary and a teal secondary it was a
    // third near-identical hue, so the series after the brand pair are all warm or neutral.
    palette: [dark ? brand400 : primary, secondary, 'rgb(245 158 11)', dark ? 'rgb(161 178 192)' : 'rgb(65 86 104)', 'rgb(236 72 153)', 'rgb(139 92 246)', 'rgb(132 204 22)'],
  };
}

/**
 * Chart colours from the live theme: the tenant's brand palette (theme.ts
 * rewrites the --brand-* variables at runtime) and light/dark mode. Recharts
 * writes colours as SVG attributes, where `var()` is not reliable, so the
 * variables are resolved to rgb() here and re-read whenever <html>'s class or
 * style changes (dark-mode toggle, branding applied after login).
 */
export function useChartColors(): ChartColors {
  const [colors, setColors] = useState<ChartColors>(() => readColors());
  useEffect(() => {
    const observer = new MutationObserver(() => setColors(readColors()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => observer.disconnect();
  }, []);
  return colors;
}
