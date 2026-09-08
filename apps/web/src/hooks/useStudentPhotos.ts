import { useEffect, useState } from 'react';
import { apiListStudentPhotos } from '../api';

/** The server's per-request id cap (MAX_STUDENT_PHOTO_BATCH), mirrored here. */
const BATCH = 200;

/**
 * Thumbnails for a set of students, fetched in one round trip per 200 ids.
 *
 * Every list that shows faces — a roster, a class list, an attendance sheet —
 * needs the same thing: the images for the rows currently on screen, and only
 * those. `GET /students` deliberately carries a `has_photo` flag instead of the
 * bytes, because it is unbounded; this is the bounded second call that fills
 * them in.
 *
 * Deliberately best-effort: a failure resolves to "no photos", so a list still
 * renders with initials rather than erroring out over decoration. It also
 * accumulates rather than replaces, so paging through a table does not re-fetch
 * faces already in hand, and a stale response from a superseded id set can only
 * add images that are still correct for their own student.
 *
 * Pass only the ids that `has_photo` marked — asking for the rest is a wasted
 * round trip that answers with nothing.
 */
export function useStudentPhotos(ids: string[]): Record<string, string> {
  const [photos, setPhotos] = useState<Record<string, string>>({});
  // The dependency is the id LIST, not the array identity: callers build a
  // fresh array on every render, which would otherwise refetch forever.
  const key = ids.join(',');

  useEffect(() => {
    const wanted = key ? key.split(',') : [];
    let live = true;
    (async () => {
      const missing = wanted.filter((id) => !(id in photos));
      if (missing.length === 0) return;
      const found: Record<string, string> = {};
      for (let i = 0; i < missing.length; i += BATCH) {
        try {
          Object.assign(found, await apiListStudentPhotos(missing.slice(i, i + BATCH)));
        } catch {
          return; // decoration only — leave the placeholders in place
        }
      }
      if (live && Object.keys(found).length > 0) setPhotos((prev) => ({ ...prev, ...found }));
    })();
    return () => {
      live = false;
    };
    // `photos` is read but must not re-trigger: it changes as a RESULT of this
    // effect, and depending on it would loop. `key` is the real input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return photos;
}
