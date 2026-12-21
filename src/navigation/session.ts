/**
 * Which navigation area to show. Task 02 replaces the source of this value with the real
 * Supabase session; this task never signs anyone in.
 */
export type SessionStatus = 'signedOut' | 'signedIn';

/**
 * Development-only switch for reviewing the signed-in shell layout before auth exists.
 * It shows empty placeholder tabs only: no user, token, or backend data is created.
 * It is ignored in production builds.
 */
export function resolveNavigationPreview(
  flag: string | undefined,
  isDevelopmentBuild: boolean,
): SessionStatus {
  return isDevelopmentBuild && flag?.trim() === 'signedIn' ? 'signedIn' : 'signedOut';
}
