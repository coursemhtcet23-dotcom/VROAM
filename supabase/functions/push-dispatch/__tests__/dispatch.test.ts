import {
  ANDROID_CHANNEL_ID,
  buildMessage,
  classifyReceipt,
  classifyTicket,
  dispatch,
  EXPO_RECEIPTS_URL,
  EXPO_SEND_URL,
  type ClaimedDelivery,
  type DeliveryResult,
  type FetchLike,
  type PushStore,
  type SentDelivery,
} from '../dispatch';

const delivery = (n: number, overrides: Partial<ClaimedDelivery> = {}): ClaimedDelivery => ({
  delivery_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  token: `ExponentPushToken[test-${n}]`,
  title: 'Payment due',
  body: 'You owe ₹150.00 for the ride to NMIMS.',
  notification_id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  notification_type: 'payment_due',
  ride_id: '20000000-0000-4000-8000-000000000001',
  ...overrides,
});

type Call = { url: string; body: unknown; headers: Record<string, string> };

function fakeStore(queued: ClaimedDelivery[], due: SentDelivery[] = []) {
  const tickets: DeliveryResult[] = [];
  const receipts: DeliveryResult[] = [];
  let remaining = [...queued];
  let receiptsLeft = [...due];
  const store: PushStore = {
    claimDeliveries: jest.fn(async (limit: number) => {
      const taken = remaining.slice(0, limit);
      remaining = remaining.slice(limit);
      return taken;
    }),
    recordTickets: jest.fn(async (r: DeliveryResult[]) => {
      tickets.push(...r);
    }),
    claimReceipts: jest.fn(async () => {
      const taken = receiptsLeft;
      receiptsLeft = [];
      return taken;
    }),
    recordReceipts: jest.fn(async (r: DeliveryResult[]) => {
      receipts.push(...r);
    }),
  };
  return { store, tickets, receipts };
}

function fakeFetch(
  handler: (url: string, body: unknown) => { status: number; json?: unknown } | Error,
) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const body: unknown = JSON.parse(init.body);
    calls.push({ url, body, headers: init.headers });
    const result = handler(url, body);
    if (result instanceof Error) throw result;
    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      json: async () => result.json,
    };
  };
  return { fetch, calls };
}

const okTickets = (body: unknown) => ({
  status: 200,
  json: { data: (body as unknown[]).map((_, i) => ({ status: 'ok', id: `ticket-${i}` })) },
});

describe('buildMessage', () => {
  it('uses the inbox title and message unchanged, on the ride updates channel', () => {
    expect(buildMessage(delivery(1))).toEqual({
      to: 'ExponentPushToken[test-1]',
      title: 'Payment due',
      body: 'You owe ₹150.00 for the ride to NMIMS.',
      sound: 'default',
      priority: 'high',
      channelId: ANDROID_CHANNEL_ID,
      data: {
        notificationId: '10000000-0000-4000-8000-000000000001',
        type: 'payment_due',
        rideId: '20000000-0000-4000-8000-000000000001',
      },
    });
  });

  it('leaves rideId out for notifications without a ride', () => {
    const message = buildMessage(
      delivery(1, { ride_id: null, notification_type: 'membership_approved' }),
    );
    expect(message.data).toEqual({
      notificationId: '10000000-0000-4000-8000-000000000001',
      type: 'membership_approved',
    });
    expect(message).not.toHaveProperty('tag');
  });

  it('sends a ride chat push with no notification id and a tag per ride (VROAM-21)', () => {
    const message = buildMessage(
      delivery(1, {
        notification_id: null,
        notification_type: 'ride_chat',
        title: 'Cara Shah wrote in your ride to VJTI Campus',
        body: 'Open the ride chat to read it.',
      }),
    );
    expect(message).toEqual({
      to: 'ExponentPushToken[test-1]',
      title: 'Cara Shah wrote in your ride to VJTI Campus',
      body: 'Open the ride chat to read it.',
      sound: 'default',
      priority: 'high',
      channelId: ANDROID_CHANNEL_ID,
      tag: 'ride-chat-20000000-0000-4000-8000-000000000001',
      data: { type: 'ride_chat', rideId: '20000000-0000-4000-8000-000000000001' },
    });
  });
});

describe('classifyTicket and classifyReceipt', () => {
  it('maps Expo results to queue outcomes', () => {
    expect(classifyTicket('d', { status: 'ok', id: 't1' })).toEqual({
      delivery_id: 'd',
      outcome: 'ok',
      ticket_id: 't1',
    });
    expect(classifyTicket('d', { status: 'ok' }).outcome).toBe('failed');
    expect(
      classifyTicket('d', { status: 'error', details: { error: 'DeviceNotRegistered' } }).outcome,
    ).toBe('device_not_registered');
    expect(
      classifyTicket('d', { status: 'error', details: { error: 'MessageRateExceeded' } }).outcome,
    ).toBe('retry');
    expect(classifyTicket('d', { status: 'error', details: { error: 'MessageTooBig' } })).toEqual({
      delivery_id: 'd',
      outcome: 'failed',
      error: 'MessageTooBig',
    });
    expect(classifyTicket('d', 'nonsense').outcome).toBe('failed');
    expect(classifyReceipt('d', undefined).outcome).toBe('pending');
    expect(classifyReceipt('d', { status: 'ok' }).outcome).toBe('delivered');
    expect(
      classifyReceipt('d', { status: 'error', details: { error: 'DeviceNotRegistered' } }).outcome,
    ).toBe('device_not_registered');
    expect(
      classifyReceipt('d', { status: 'error', details: { error: 'InvalidCredentials' } }).outcome,
    ).toBe('failed');
  });

  it('never stores free text as an error code', () => {
    const r = classifyTicket('d', {
      status: 'error',
      message: 'token ExponentPushToken[x] bad',
      details: { error: 'a b' },
    });
    expect(r.error).toBe('TicketError');
  });
});

describe('dispatch', () => {
  it('sends each claimed push once and records its ticket', async () => {
    const { store, tickets } = fakeStore([delivery(1), delivery(2)]);
    const { fetch, calls } = fakeFetch((_url, body) => okTickets(body));
    const summary = await dispatch({ store, fetch });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(EXPO_SEND_URL);
    expect((calls[0]?.body as { to: string }[]).map((m) => m.to)).toEqual([
      'ExponentPushToken[test-1]',
      'ExponentPushToken[test-2]',
    ]);
    expect(calls[0]?.headers.Authorization).toBeUndefined();
    expect(tickets.map((t) => t.outcome)).toEqual(['ok', 'ok']);
    expect(summary).toMatchObject({ claimed: 2, sent: 2, failed: 0 });
  });

  it('sends the Expo access token only when configured', async () => {
    const { store } = fakeStore([delivery(1)]);
    const { fetch, calls } = fakeFetch((_url, body) => okTickets(body));
    await dispatch({ store, fetch, accessToken: 'expo-test-token' });
    expect(calls[0]?.headers.Authorization).toBe('Bearer expo-test-token');
  });

  it('batches at most 100 messages per request and keeps claiming until the queue is empty', async () => {
    const queued = Array.from({ length: 230 }, (_, i) => delivery(i + 1));
    const { store, tickets } = fakeStore(queued);
    const { fetch, calls } = fakeFetch((_url, body) => okTickets(body));
    const summary = await dispatch({ store, fetch });
    expect(calls.map((c) => (c.body as unknown[]).length)).toEqual([100, 100, 30]);
    expect(new Set(tickets.map((t) => t.delivery_id)).size).toBe(230);
    expect(summary.sent).toBe(230);
  });

  it('stops after maxRounds so one call cannot run forever', async () => {
    const queued = Array.from({ length: 500 }, (_, i) => delivery(i + 1));
    const { store } = fakeStore(queued);
    const { fetch, calls } = fakeFetch((_url, body) => okTickets(body));
    await dispatch({ store, fetch, maxRounds: 2 });
    expect(calls).toHaveLength(2);
  });

  it('retries later when Expo is busy or down (429 / 5xx)', async () => {
    for (const status of [429, 503]) {
      const { store, tickets } = fakeStore([delivery(1)]);
      const { fetch } = fakeFetch(() => ({ status }));
      const summary = await dispatch({ store, fetch });
      expect(tickets).toEqual([
        { delivery_id: delivery(1).delivery_id, outcome: 'retry', error: `HTTP_${status}` },
      ]);
      expect(summary.retried).toBe(1);
    }
  });

  it('drops a batch whose result is unknown instead of risking a duplicate push', async () => {
    const { store, tickets } = fakeStore([delivery(1)]);
    const { fetch } = fakeFetch(() => new Error('socket hang up'));
    const summary = await dispatch({ store, fetch });
    expect(tickets).toEqual([
      { delivery_id: delivery(1).delivery_id, outcome: 'failed', error: 'NetworkError' },
    ]);
    expect(summary.uncertain).toBe(1);
  });

  it('drops a batch Expo rejects (4xx) or answers with the wrong number of tickets', async () => {
    const rejected = fakeStore([delivery(1)]);
    await dispatch({ store: rejected.store, fetch: fakeFetch(() => ({ status: 400 })).fetch });
    expect(rejected.tickets[0]).toMatchObject({ outcome: 'failed', error: 'HTTP_400' });

    const short = fakeStore([delivery(1), delivery(2)]);
    await dispatch({
      store: short.store,
      fetch: fakeFetch(() => ({ status: 200, json: { data: [] } })).fetch,
    });
    expect(short.tickets.map((t) => t.error)).toEqual(['BadResponse', 'BadResponse']);
  });

  it('records per-message errors, including unregistered phones', async () => {
    const { store, tickets } = fakeStore([delivery(1), delivery(2)]);
    const { fetch } = fakeFetch(() => ({
      status: 200,
      json: {
        data: [
          { status: 'error', details: { error: 'DeviceNotRegistered' } },
          { status: 'ok', id: 't2' },
        ],
      },
    }));
    const summary = await dispatch({ store, fetch });
    expect(tickets.map((t) => t.outcome)).toEqual(['device_not_registered', 'ok']);
    expect(summary).toMatchObject({ sent: 1, unregistered: 1 });
  });

  it('checks receipts for due pushes and treats missing ones as not ready', async () => {
    const due: SentDelivery[] = [
      { delivery_id: 'a', ticket_id: 't-a' },
      { delivery_id: 'b', ticket_id: 't-b' },
      { delivery_id: 'c', ticket_id: 't-c' },
    ];
    const { store, receipts } = fakeStore([], due);
    const { fetch, calls } = fakeFetch(() => ({
      status: 200,
      json: {
        data: {
          't-a': { status: 'ok' },
          't-b': { status: 'error', details: { error: 'DeviceNotRegistered' } },
        },
      },
    }));
    const summary = await dispatch({ store, fetch });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(EXPO_RECEIPTS_URL);
    expect(calls[0]?.body).toEqual({ ids: ['t-a', 't-b', 't-c'] });
    expect(receipts.map((r) => [r.delivery_id, r.outcome])).toEqual([
      ['a', 'delivered'],
      ['b', 'device_not_registered'],
      ['c', 'pending'],
    ]);
    expect(summary).toMatchObject({ receiptsChecked: 3, unregistered: 1 });
  });

  it('leaves receipts for a later run when Expo cannot be reached', async () => {
    const { store, receipts } = fakeStore([], [{ delivery_id: 'a', ticket_id: 't-a' }]);
    await dispatch({ store, fetch: fakeFetch(() => new Error('offline')).fetch });
    expect(receipts).toEqual([{ delivery_id: 'a', outcome: 'pending' }]);
  });

  it('does nothing when there is nothing to send or check', async () => {
    const { store } = fakeStore([]);
    const { fetch, calls } = fakeFetch(() => ({ status: 200, json: {} }));
    expect(await dispatch({ store, fetch })).toMatchObject({ claimed: 0, receiptsChecked: 0 });
    expect(calls).toHaveLength(0);
  });

  it('lets database errors reach the caller', async () => {
    const { store } = fakeStore([]);
    store.claimDeliveries = async () => {
      throw new Error('claim_push_deliveries failed (42501)');
    };
    await expect(
      dispatch({ store, fetch: fakeFetch(() => ({ status: 200 })).fetch }),
    ).rejects.toThrow('42501');
  });
});
