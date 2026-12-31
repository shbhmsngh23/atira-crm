import { useSyncExternalStore, useMemo } from 'react';
import { toast } from 'sonner';
import { readPreferences, type Preferences } from '@/lib/inbox/personal-views';

function subscribe(fn: () => void) {
  window.addEventListener('storage', fn);
  window.addEventListener('atira-views', fn);
  return () => {
    window.removeEventListener('storage', fn);
    window.removeEventListener('atira-views', fn);
  };
}
export function usePersonalViews(key: string | null) {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return key ? localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    () => null
  );
  const prefs = useMemo(() => readPreferences(raw), [raw]);
  function update(next: Preferences) {
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event('atira-views'));
    } catch {
      toast.error('Could not save preferences on this device.');
    }
  }
  return { prefs, update };
}
