import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

export interface ProfileRecord {
  id: string;
  displayName: string;
  profilePhotoUrl: string | null;
  onboardingCompletedAt: string | null;
}

export interface PrivateDetailsRecord {
  phone: string | null;
  upiId: string | null;
}

export interface OnboardingSnapshot {
  profile: ProfileRecord | null;
  privateDetails: PrivateDetailsRecord | null;
}

export type RepositoryErrorKind =
  | 'offline'
  | 'sessionExpired'
  | 'phoneTaken'
  | 'contactMissing'
  | 'contactRequired'
  | 'invalidInput'
  | 'profileMissing'
  | 'forbidden'
  | 'unknown';

export interface RepositoryError {
  kind: RepositoryErrorKind;
  message: string;
}

export type RepositoryResult<T> = { ok: true; data: T } | { ok: false; error: RepositoryError };

const messages: Record<RepositoryErrorKind, string> = {
  offline: 'You seem to be offline. Check your connection and try again.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  phoneTaken: 'This phone number is already linked to another VROAM account.',
  contactMissing: 'Add your phone number and UPI ID.',
  contactRequired: 'Your phone number and UPI ID can be changed but not removed.',
  invalidInput: 'Some details aren’t in the expected format. Check them and try again.',
  profileMissing: 'Your profile isn’t set up yet. Complete your profile first.',
  forbidden: 'You don’t have permission to make this change.',
  unknown: 'Something went wrong while saving. Please try again.',
};

/** A database error as the app reads it; `hint` tells apart refusals sharing a SQLSTATE. */
export type DatabaseError = Pick<PostgrestError, 'code' | 'message'> & { hint?: string | null };

/**
 * Hints from changelog 022 (VROAM-25): VRK01 a phone number or UPI ID is missing (P0002, so
 * older apps show "complete your profile"); VRK02 a saved one can't be removed (23514).
 */
export function contactDetailsRefusal(
  error: DatabaseError,
): 'contactMissing' | 'contactRequired' | null {
  if (error.hint === 'VRK01') return 'contactMissing';
  if (error.hint === 'VRK02') return 'contactRequired';
  return null;
}

/** Maps PostgREST/Postgres errors to user-facing categories. Exported for tests. */
export function toRepositoryError(error: DatabaseError): RepositoryError {
  const kind = ((): RepositoryErrorKind => {
    const contact = contactDetailsRefusal(error);
    if (contact) return contact;
    switch (error.code) {
      case '23505':
        return 'phoneTaken';
      case '23514':
      case '22001':
        return 'invalidInput';
      case '23503':
      case 'P0002':
        return 'profileMissing';
      case '28000':
      case 'PGRST301':
      case 'PGRST303':
        return 'sessionExpired';
      case '42501':
        return 'forbidden';
      default:
        return /network request failed|failed to fetch|network error/i.test(error.message)
          ? 'offline'
          : 'unknown';
    }
  })();
  return { kind, message: messages[kind] };
}

const fail = <T>(error: DatabaseError): RepositoryResult<T> => ({
  ok: false,
  error: toRepositoryError(error),
});

interface ProfileRow {
  id: string;
  display_name: string;
  profile_photo_url: string | null;
  onboarding_completed_at: string | null;
}

interface PrivateDetailsRow {
  phone: string | null;
  upi_id: string | null;
}

/** Profile setup's values (VROAM-25: the phone number and UPI ID are required). */
export interface SetupDetailsInput {
  displayName: string;
  profilePhotoUrl: string | null;
  phone: string;
  upiId: string;
}

export interface OnboardingRepository {
  fetchSnapshot(userId: string): Promise<RepositoryResult<OnboardingSnapshot>>;
  /** Saves name, photo, phone number and UPI ID together; a retry with the same values is harmless. */
  saveSetupDetails(input: SetupDetailsInput): Promise<RepositoryResult<null>>;
  /** Profile → Phone number: changes the number, which can't be emptied. */
  savePhone(phone: string): Promise<RepositoryResult<null>>;
  saveUpiId(upiId: string): Promise<RepositoryResult<null>>;
  completeOnboarding(): Promise<RepositoryResult<string>>;
}

/** Data access for onboarding. All writes go through RLS-protected RPCs (changelogs 002, 022). */
export function createOnboardingRepository(client: SupabaseClient): OnboardingRepository {
  return {
    async fetchSnapshot(userId) {
      const [profileResult, privateResult] = await Promise.all([
        client
          .from('profiles')
          .select('id, display_name, profile_photo_url, onboarding_completed_at')
          .eq('id', userId)
          .maybeSingle<ProfileRow>(),
        client
          .from('user_private_details')
          .select('phone, upi_id')
          .eq('user_id', userId)
          .maybeSingle<PrivateDetailsRow>(),
      ]);
      if (profileResult.error) return fail(profileResult.error);
      if (privateResult.error) return fail(privateResult.error);

      const profileRow = profileResult.data;
      const privateRow = privateResult.data;
      return {
        ok: true,
        data: {
          profile: profileRow
            ? {
                id: profileRow.id,
                displayName: profileRow.display_name,
                profilePhotoUrl: profileRow.profile_photo_url,
                onboardingCompletedAt: profileRow.onboarding_completed_at,
              }
            : null,
          privateDetails: privateRow ? { phone: privateRow.phone, upiId: privateRow.upi_id } : null,
        },
      };
    },

    async saveSetupDetails({ displayName, profilePhotoUrl, phone, upiId }) {
      const { error } = await client.rpc('save_my_setup_details', {
        p_display_name: displayName,
        p_profile_photo_url: profilePhotoUrl,
        p_phone: phone,
        p_upi_id: upiId,
      });
      return error ? fail(error) : { ok: true, data: null };
    },

    async savePhone(phone) {
      const { error } = await client.rpc('set_my_phone', { p_phone: phone });
      return error ? fail(error) : { ok: true, data: null };
    },

    async saveUpiId(upiId) {
      const { error } = await client.rpc('set_my_upi_id', { p_upi_id: upiId });
      return error ? fail(error) : { ok: true, data: null };
    },

    async completeOnboarding() {
      const { data, error } = await client.rpc('complete_my_onboarding');
      if (error) return fail(error);
      if (typeof data !== 'string') {
        return { ok: false, error: { kind: 'unknown', message: messages.unknown } };
      }
      return { ok: true, data };
    },
  };
}
