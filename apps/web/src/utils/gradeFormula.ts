/**
 * Hand-mirror of the contracts' grade formula (apps/web never imports @eduscola/contracts):
 * 'CC_20_DS_20_EX_60' ⇄ weights. Weights are whole numbers 0–99 that total 100 (feedback #511).
 */
import { translate } from '../i18n/runtime';

export interface FormulaWeights { cc: number; tp: number; ds: number; exam: number }

const FORMULA_RE = /^CC_(\d{1,2})(?:_TP_(\d{1,2}))?(?:_DS_(\d{1,2}))?_EX_(\d{1,2})$/;

export function parseFormula(formula: string | null | undefined): FormulaWeights {
  const m = FORMULA_RE.exec(formula ?? '');
  if (!m) return { cc: 40, tp: 0, ds: 0, exam: 60 };
  const w = { cc: Number(m[1]), tp: Number(m[2] ?? 0), ds: Number(m[3] ?? 0), exam: Number(m[4]) };
  return w.cc + w.tp + w.ds + w.exam === 100 ? w : { cc: 40, tp: 0, ds: 0, exam: 60 };
}

export function formatFormula(w: FormulaWeights): string {
  return `CC_${w.cc}${w.tp ? `_TP_${w.tp}` : ''}${w.ds ? `_DS_${w.ds}` : ''}_EX_${w.exam}`;
}

/** "CC 20 % · DS 20 % · Examen 60 %" — what the sheets print (CC/TP/DS are the same in every language). */
export function describeFormula(w: FormulaWeights): string {
  return [`CC ${w.cc} %`, w.tp ? `TP ${w.tp} %` : null, w.ds ? `DS ${w.ds} %` : null, translate('Exam {weight} %', { weight: w.exam })].filter(Boolean).join(' · ');
}
