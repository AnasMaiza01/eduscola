import { useCallback, useEffect, useState } from 'react';
import { apiListSeanceSlots, SeanceSlot } from '../api';

/** The school's séance time slots (feedback #481). `loaded` is false until the first answer. */
export function useSeanceSlots(): { slots: SeanceSlot[]; isDefault: boolean; loaded: boolean; set: (slots: SeanceSlot[], isDefault: boolean) => void; reload: () => Promise<void> } {
  const [slots, setSlots] = useState<SeanceSlot[]>([]);
  const [isDefault, setIsDefault] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    try {
      const r = await apiListSeanceSlots();
      setSlots(r.slots);
      setIsDefault(r.isDefault);
    } catch {
      // No slots is a valid state: the form falls back to typing the times.
      setSlots([]);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { slots, isDefault, loaded, set: (s, d) => { setSlots(s); setIsDefault(d); }, reload };
}
