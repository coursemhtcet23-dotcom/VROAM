import type { RideResult } from './ridesRepository';

/**
 * A failure that says nothing about the ride (offline or an unexpected error). A live reload
 * that fails this way keeps what is on screen instead of replacing it with an error (VROAM-25).
 */
export function isPassingFailure(result: RideResult<unknown>): boolean {
  return !result.ok && (result.error.kind === 'offline' || result.error.kind === 'unknown');
}
