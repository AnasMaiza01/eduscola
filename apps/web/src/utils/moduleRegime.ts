/**
 * Hand-mirror of the contracts' `normalizeModuleRegime` (feedback #543): a subject is Mixte
 * (CC + exam, stored 'MX'), Contrôle Continu (CC only, stored 'CC') or Projet (one mark at 100 %,
 * stored 'P'). The school's data also spells Mixte 'Mx' / 'mixte'; any other legacy value
 * ('MX/CC/P') is left as typed.
 */
export type ModuleRegime = 'MX' | 'CC' | 'P';

export function normalizeModuleRegime(raw: string | null | undefined): ModuleRegime | null {
  const v = (raw ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (v === 'mx' || v === 'mixte' || v === 'mixed') return 'MX';
  if (v === 'cc' || v === 'controle continu') return 'CC';
  if (v === 'p' || v === 'projet' || v === 'project') return 'P';
  return null;
}

/** 'Mixte' | 'Contrôle continu' | 'Projet' | the legacy value as stored | null. */
export function moduleRegimeLabel(raw: string | null | undefined): string | null {
  const r = normalizeModuleRegime(raw);
  return r === 'MX' ? 'Mixte' : r === 'CC' ? 'Contrôle continu' : r === 'P' ? 'Projet' : raw?.trim() || null;
}
