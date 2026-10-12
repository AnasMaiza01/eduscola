import { useEffect, useState } from 'react';
import { apiListClasses, apiListCohorts } from '../api';

/**
 * id → class name for every class AND cohort the caller can see.
 *
 * A student's `class_id` points at `classes__class` on tenants that use classes
 * and at a cohort on the ones that do not (iteam_university), so both are read
 * and merged. Deliberately NOT year-scoped: a picker can show a student from any
 * year, and a name is the same whichever year is selected. Cached for a minute
 * so the several pickers a page mounts share one pair of requests; a failure
 * (a role that may not list classes) yields an empty map, i.e. no prefix.
 */
const TTL_MS = 60_000;
let cache: { at: number; map: Promise<Map<string, string>> } | null = null;

function load(): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.map;
  const map = Promise.all([
    apiListClasses().catch(() => []),
    apiListCohorts().catch(() => []),
  ]).then(([classes, cohorts]) => {
    const names = new Map<string, string>();
    for (const c of [...cohorts, ...classes]) if (c.name) names.set(String(c.id), c.name);
    return names;
  });
  cache = { at: Date.now(), map };
  return map;
}

export function useClassNames(): Map<string, string> {
  const [names, setNames] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    void load().then((m) => { if (live) setNames(m); });
    return () => { live = false; };
  }, []);
  return names;
}
