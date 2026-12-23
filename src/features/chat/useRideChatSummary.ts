import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { useChatRepository } from './ChatProvider';
import type { RideChatSummary } from './rideChat';

/**
 * The viewer's summary of one ride's chat, for the "Ride chat" button: whether they can read
 * it and how many messages are unread. Re-read when `refreshKey` changes (ride status, the
 * viewer's seat), when `active` becomes true (the screen regains focus) and when the app
 * returns to the foreground. Null while unknown, signed out or without a chat repository.
 * A failed read keeps the last answer for the same ride and key.
 */
export function useRideChatSummary(
  rideId: string | null,
  refreshKey: string,
  active: boolean,
): RideChatSummary | null {
  const repository = useChatRepository();
  const key = `${rideId ?? ''}|${refreshKey}`;
  const [result, setResult] = useState<{ key: string; summary: RideChatSummary } | null>(null);
  const [tick, setTick] = useState(0);
  const enabled = active && repository !== null && rideId !== null;
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!enabled) return undefined;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') reload();
    });
    return () => subscription.remove();
  }, [enabled, reload]);

  useEffect(() => {
    if (!enabled || !repository || !rideId) return undefined;
    let live = true;
    void repository.getSummary(rideId).then((response) => {
      if (live && response.ok) setResult({ key, summary: response.data });
    });
    return () => {
      live = false;
    };
  }, [enabled, repository, rideId, key, tick]);

  if (!repository || !rideId || !result || result.key !== key) return null;
  return result.summary;
}
