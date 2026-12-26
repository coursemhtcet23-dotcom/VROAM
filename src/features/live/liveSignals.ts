/**
 * Live-update signals (VROAM-25, changelog 023), sent by the database on the person's own
 * channel. They carry ids only: the app loads the data through the usual functions, which
 * check access again. Anything malformed is ignored.
 */
export type LiveSignal =
  /** A notification was added for this person. */
  | { kind: 'notification'; id: string }
  /** A ride they are on, asked to join or are viewing changed. */
  | { kind: 'ride'; rideId: string }
  /** A ride in the community list they are viewing changed. */
  | { kind: 'feed'; communityId: string }
  /** A new chat message in one of their rides (changelog 018). */
  | { kind: 'chat'; rideId: string; seq: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export function parseLiveSignal(event: unknown, payload: unknown): LiveSignal | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as Record<string, unknown>;
  switch (event) {
    case 'notification':
      return isUuid(p.id) ? { kind: 'notification', id: p.id } : null;
    case 'ride':
      return isUuid(p.rideId) ? { kind: 'ride', rideId: p.rideId } : null;
    case 'feed':
      return isUuid(p.communityId) ? { kind: 'feed', communityId: p.communityId } : null;
    case 'message': {
      const seq = p.seq;
      if (!isUuid(p.rideId) || typeof seq !== 'number' || !Number.isInteger(seq) || seq < 1) {
        return null;
      }
      return { kind: 'chat', rideId: p.rideId, seq };
    }
    default:
      return null;
  }
}
