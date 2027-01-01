import { useCallback, useRef, useState } from 'react';

import type { SignInFailureReason } from './googleSignIn';
import { useAuth } from './AuthProvider';

export interface GoogleSignInAction {
  start: () => Promise<void>;
  busy: boolean;
  /** Shown inline after the user closes the Google window without finishing. */
  cancelled: boolean;
}

/**
 * Runs Google sign-in and routes failures to `onFailed`. Success needs no handling here:
 * once the backend holds a session, the navigator switches to the signed-in area.
 */
export function useGoogleSignInAction(
  onFailed: (reason: SignInFailureReason) => void,
): GoogleSignInAction {
  const { signInWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const running = useRef(false);

  const start = useCallback(async () => {
    if (running.current) return; // Prevent double taps from opening two browser sessions.
    running.current = true;
    setBusy(true);
    setCancelled(false);
    try {
      const result = await signInWithGoogle();
      if (result.kind === 'cancelled') setCancelled(true);
      if (result.kind === 'failed') onFailed(result.reason);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [signInWithGoogle, onFailed]);

  return { start, busy, cancelled };
}
