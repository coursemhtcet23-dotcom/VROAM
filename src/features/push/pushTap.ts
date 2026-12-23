/** The type of a ride chat push (VROAM-21): it opens the ride chat and has no inbox item. */
export const RIDE_CHAT_PUSH_TYPE = 'ride_chat';

/**
 * What a tapped push carries (set by the push-dispatch Edge Function). Only ids, no text.
 * notificationId is null only for a ride chat push, which always has a rideId.
 */
export type PushTap = {
  notificationId: string | null;
  type: string;
  rideId: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Reads a push's data; anything malformed is ignored rather than trusted. */
export function parsePushTap(data: unknown): PushTap | null {
  if (typeof data !== 'object' || data === null) return null;
  const { notificationId, type, rideId } = data as Record<string, unknown>;
  if (typeof type !== 'string' || !/^[a-z_]{1,64}$/.test(type)) return null;
  if (type === RIDE_CHAT_PUSH_TYPE) {
    if (!isUuid(rideId) || notificationId !== undefined) return null;
    return { notificationId: null, type, rideId };
  }
  if (!isUuid(notificationId)) return null;
  if (rideId !== undefined && rideId !== null && !isUuid(rideId)) return null;
  return { notificationId, type, rideId: typeof rideId === 'string' ? rideId : null };
}
