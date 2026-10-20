/**
 * Hand-mirror of the contracts' student-name helpers (apps/web never imports @eduscola/contracts).
 * A school orders — and writes — student names in grade lists by last name ("Nom Prénom", the
 * default) or by first name (feedback #551, Settings → Student names).
 */
export type StudentNameOrder = 'first' | 'last';
type Named = { name?: string | null; first_name?: string | null; last_name?: string | null };

export function studentDisplayName(s: Named, order: StudentNameOrder): string | null {
  const first = s.first_name?.trim();
  const last = s.last_name?.trim();
  if (order === 'last' && first && last) return `${last} ${first}`;
  return s.name ?? ([first, last].filter(Boolean).join(' ') || null);
}

export function compareStudentNames(a: Named, b: Named, order: StudentNameOrder): number {
  const key = (s: Named) => {
    const first = s.first_name?.trim() ?? '';
    const last = s.last_name?.trim() ?? '';
    if (!first && !last) return [s.name ?? ''];
    return order === 'last' ? [last, first] : [first, last];
  };
  const ka = key(a);
  const kb = key(b);
  for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
    const c = (ka[i] ?? '').localeCompare(kb[i] ?? '', 'fr', { sensitivity: 'base' });
    if (c) return c;
  }
  return 0;
}
