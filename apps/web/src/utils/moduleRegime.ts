/**
 * Hand-mirror of the contracts' `normalizeModuleRegime` (feedback #543): a subject is Mixte
 * (CC + exam, stored 'MX') or Contrôle Continu (CC only, stored 'CC'). The school's data also
 * spells Mixte 'Mx' / 'mixte'; any other legacy value ('P') is left as typed.
 */
export type ModuleRegime = 'MX' | 'CC';

export function normalizeModuleRegime(raw: string | null | undefined): ModuleRegime | null {
  const v = (raw ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (v === 'mx' || v === 'mixte' || v === 'mixed') return 'MX';
  if (v === 'cc' || v === 'controle continu') return 'CC';
  return null;
}

/** 'Mixte' | 'Contrôle continu' | the legacy value as stored | null. */
export function moduleRegimeLabel(raw: string | null | undefined): string | null {
  const r = normalizeModuleRegime(raw);
  return r === 'MX' ? 'Mixte' : r === 'CC' ? 'Contrôle continu' : raw?.trim() || null;
}
