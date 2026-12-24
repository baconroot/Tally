import { useCallback, useEffect, useState } from 'react';

export interface ReimbursePrefs {
  enabled: boolean;
  showPayout: boolean;
  allBooks: boolean;
}

const KEYS = {
  enabled: 'cocost_pref_reimburse',
  showPayout: 'cocost_pref_reimburse_payout',
  allBooks: 'cocost_pref_reimburse_all',
} as const;

const EVENT_NAME = 'tally:prefs-changed';

export function readReimbursePrefs(): ReimbursePrefs {
  if (typeof window === 'undefined') {
    return { enabled: true, showPayout: true, allBooks: false };
  }
  return {
    enabled: localStorage.getItem(KEYS.enabled) !== '0',
    showPayout: localStorage.getItem(KEYS.showPayout) !== '0',
    allBooks: localStorage.getItem(KEYS.allBooks) === '1',
  };
}

export function useReimbursePrefs() {
  const [prefs, setPrefs] = useState<ReimbursePrefs>(readReimbursePrefs);

  useEffect(() => {
    const sync = () => setPrefs(readReimbursePrefs());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const update = useCallback((patch: Partial<ReimbursePrefs>) => {
    if (patch.enabled !== undefined) {
      localStorage.setItem(KEYS.enabled, patch.enabled ? '1' : '0');
    }
    if (patch.showPayout !== undefined) {
      localStorage.setItem(KEYS.showPayout, patch.showPayout ? '1' : '0');
    }
    if (patch.allBooks !== undefined) {
      localStorage.setItem(KEYS.allBooks, patch.allBooks ? '1' : '0');
    }
    setPrefs(readReimbursePrefs());
    window.dispatchEvent(new Event(EVENT_NAME));
  }, []);

  return { prefs, updatePrefs: update };
}
