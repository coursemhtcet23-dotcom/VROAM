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
  invalidInput: 'Some details aren’t in the expected format. Check them and try again.',
  profileMissing: 'Your profile isn’t set up yet. Complete your profile first.',
  forbidden: 'You don’t have permission to make this change.',
  unknown: 'Something went wrong while saving. Please try again.',
};

/** Maps PostgREST/Postgres errors to user-facing categories. Exported for tests. */
export function toRepositoryError(
  error: Pick<PostgrestError, 'code' | 'message'>,
): RepositoryError {
  const kind = ((): RepositoryErrorKind => {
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

const fail = <T>(error: Pick<PostgrestError, 'code' | 'message'>): RepositoryResult<T> => ({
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

export interface SaveProfileInput {
  displayName: string;
  profilePhotoUrl: string | null;
  phone: string | null;
}

export interface OnboardingRepository {
  fetchSnapshot(userId: string): Promise<RepositoryResult<OnboardingSnapshot>>;
  saveProfile(input: SaveProfileInput): Promise<RepositoryResult<null>>;
  saveUpiId(upiId: string | null): Promise<RepositoryResult<null>>;
  completeOnboarding(): Promise<RepositoryResult<string>>;
}

/** Data access for onboarding. All writes go through RLS-protected RPCs (changelog 002). */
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

    async saveProfile({ displayName, profilePhotoUrl, phone }) {
      const { error } = await client.rpc('upsert_my_profile', {
        p_display_name: displayName,
        p_profile_photo_url: profilePhotoUrl,
        p_phone: phone,
      });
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
