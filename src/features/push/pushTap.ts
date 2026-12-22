/** What a tapped push carries (set by the push-dispatch Edge Function). Only ids, no text. */
export type PushTap = {
  notificationId: string;
  type: string;
  rideId: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads a push's data; anything malformed is ignored rather than trusted. */
export function parsePushTap(data: unknown): PushTap | null {
  if (typeof data !== 'object' || data === null) return null;
  const { notificationId, type, rideId } = data as Record<string, unknown>;
  if (typeof notificationId !== 'string' || !UUID.test(notificationId)) return null;
  if (typeof type !== 'string' || !/^[a-z_]{1,64}$/.test(type)) return null;
  if (
    rideId !== undefined &&
    rideId !== null &&
    (typeof rideId !== 'string' || !UUID.test(rideId))
  ) {
    return null;
  }
  return { notificationId, type, rideId: typeof rideId === 'string' ? rideId : null };
}
