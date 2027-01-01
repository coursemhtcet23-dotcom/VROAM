import type {
  ChannelConnection,
  ChannelSubscription,
  DatabaseFunctions,
  LiveUpdates,
} from '../../platform/backend';
import { parseLiveSignal, type LiveSignal } from './liveSignals';

/** Which open screen a heartbeat is for: one ride, or one community's ride list. */
export type LiveViewingKind = 'ride' | 'feed';

export interface LiveRepository {
  /** Signals on the person's own channel, shared with the ride chat. */
  subscribe(
    userId: string,
    onSignal: (signal: LiveSignal) => void,
    onConnection: (state: ChannelConnection) => void,
  ): ChannelSubscription;
  /**
   * The open screen's heartbeat, so the database signals this person about it. A failure
   * only means fewer live updates, so it resolves either way and reports whether it worked.
   */
  setViewing(kind: LiveViewingKind, targetId: string, viewing: boolean): Promise<boolean>;
}

export function createLiveRepository(client: DatabaseFunctions & LiveUpdates): LiveRepository {
  return {
    subscribe(userId, onSignal, onConnection) {
      return client.listenToUser(userId, {
        onEvent(event, payload) {
          const signal = parseLiveSignal(event, payload);
          if (signal) onSignal(signal);
        },
        onConnection,
      });
    },
    async setViewing(kind, targetId, viewing) {
      const { error } = await client.rpc('set_live_viewing', {
        p_kind: kind,
        p_target_id: targetId,
        p_viewing: viewing,
      });
      return error === null;
    },
  };
}
