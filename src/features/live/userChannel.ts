import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

/** The state of the person's own live-update channel. */
export type ChannelConnection = 'connecting' | 'live' | 'down';

export interface ChannelListener {
  onEvent(event: unknown, payload: unknown): void;
  onConnection(state: ChannelConnection): void;
}

export interface ChannelSubscription {
  /** Stops listening; the channel (and, with no other channel, the connection) closes with the last listener. */
  close(): void;
}

/** The person's own private channel; the database lets only them receive on it (changeset 062). */
export const userChannelTopic = (userId: string) => `ride-chat-user:${userId}`;

interface SharedChannel {
  listeners: Set<ChannelListener>;
  channel: RealtimeChannel | null;
  state: ChannelConnection;
  closed: boolean;
}

const shared = new WeakMap<SupabaseClient, Map<string, SharedChannel>>();

function open(client: SupabaseClient, userId: string, entry: SharedChannel): void {
  const notify = (state: ChannelConnection) => {
    entry.state = state;
    for (const listener of [...entry.listeners]) listener.onConnection(state);
  };
  // Private channels need the user's token on the socket before joining.
  void client.realtime
    .setAuth()
    .then(() => {
      if (entry.closed) return;
      entry.channel = client
        .channel(userChannelTopic(userId), { config: { private: true } })
        .on('broadcast', { event: '*' }, (message: { event?: unknown; payload?: unknown }) => {
          for (const listener of [...entry.listeners]) {
            listener.onEvent(message.event, message.payload);
          }
        })
        .subscribe((status) => {
          if (entry.closed) return;
          notify(status === 'SUBSCRIBED' ? 'live' : 'down');
        });
    })
    .catch(() => {
      if (!entry.closed) notify('down');
    });
}

/**
 * Listens on the person's own channel (VROAM-21 chat and VROAM-25 live updates). Every
 * listener for the same person shares one channel, because the Realtime client keeps one
 * channel per topic: closing it for one listener would close it for all.
 */
export function listenOnUserChannel(
  client: SupabaseClient,
  userId: string,
  listener: ChannelListener,
): ChannelSubscription {
  let byUser = shared.get(client);
  if (!byUser) {
    byUser = new Map();
    shared.set(client, byUser);
  }
  let entry = byUser.get(userId);
  if (!entry) {
    entry = { listeners: new Set(), channel: null, state: 'connecting', closed: false };
    byUser.set(userId, entry);
    entry.listeners.add(listener);
    open(client, userId, entry);
  } else {
    entry.listeners.add(listener);
    listener.onConnection(entry.state);
  }
  const current = entry;
  let closed = false;
  return {
    close() {
      if (closed) return;
      closed = true;
      current.listeners.delete(listener);
      if (current.listeners.size > 0) return;
      current.closed = true;
      if (current.channel) void client.removeChannel(current.channel);
      current.channel = null;
      if (byUser?.get(userId) === current) byUser.delete(userId);
    },
  };
}
