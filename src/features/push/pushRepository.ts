import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { toRepositoryError } from '../onboarding/onboardingRepository';

/** Device registration calls (VROAM-16). Tokens are never read back from the server. */

export type PushErrorKind =
  'offline' | 'sessionExpired' | 'deletedAccount' | 'notRegistered' | 'invalid' | 'unknown';

export interface PushError {
  kind: PushErrorKind;
  message: string;
}

export type PushResult<T> = { ok: true; data: T } | { ok: false; error: PushError };

const messages: Record<PushErrorKind, string> = {
  offline: 'You seem to be offline. Check your connection and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  deletedAccount: 'This account has been deleted.',
  notRegistered: 'This phone isn’t set up for push notifications yet. Try again.',
  invalid: 'This phone couldn’t be set up for push notifications.',
  unknown: 'Couldn’t update push notifications. Please try again.',
};

export function toPushError(error: Pick<PostgrestError, 'code' | 'message'>): PushError {
  const kind = ((): PushErrorKind => {
    switch (error.code) {
      case 'VRD05':
        return 'deletedAccount';
      case 'VRT02':
        return 'notRegistered';
      case 'VRT01':
        return 'invalid';
    }
    const general = toRepositoryError(error).kind;
    return general === 'offline' || general === 'sessionExpired' ? general : 'unknown';
  })();
  return { kind, message: messages[kind] };
}

export interface PushRepository {
  /** Saves this phone for the signed-in user; returns whether push is on for it. */
  register(token: string): Promise<PushResult<boolean>>;
  /** Turns push on or off for this phone; returns the new state. */
  setEnabled(token: string, enabled: boolean): Promise<PushResult<boolean>>;
  /** Removes this phone from the signed-in user (sign-out). */
  unregister(token: string): Promise<PushResult<boolean>>;
}

const asBoolean = (data: unknown): PushResult<boolean> =>
  typeof data === 'boolean'
    ? { ok: true, data }
    : { ok: false, error: { kind: 'unknown', message: messages.unknown } };

export function createPushRepository(client: SupabaseClient): PushRepository {
  return {
    async register(token) {
      const { data, error } = await client.rpc('register_my_push_device', {
        p_token: token,
        p_platform: 'android',
      });
      return error ? { ok: false, error: toPushError(error) } : asBoolean(data);
    },
    async setEnabled(token, enabled) {
      const { data, error } = await client.rpc('set_my_push_enabled', {
        p_token: token,
        p_enabled: enabled,
      });
      return error ? { ok: false, error: toPushError(error) } : asBoolean(data);
    },
    async unregister(token) {
      const { data, error } = await client.rpc('unregister_my_push_device', { p_token: token });
      return error ? { ok: false, error: toPushError(error) } : asBoolean(data);
    },
  };
}
