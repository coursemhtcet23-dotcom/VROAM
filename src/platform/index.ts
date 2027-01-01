import type { Backend } from './backend';
import { getSupabaseBackend } from './supabase';

/**
 * The backend this app build uses: the one place that chooses it (VROAM-26). Created once.
 * Throws a descriptive error when the build isn't configured, so the UI can show it.
 */
export const getBackend = (): Backend => getSupabaseBackend();
