import { handlePushDispatch } from '../handler';

const post = () => new Request('https://x.invalid', { method: 'POST', body: '{"reason":"new"}' });
const DELIVERY = {
  delivery_id: '00000000-0000-4000-8000-000000000001',
  token: 'ExponentPushToken[test-1]',
  title: 'Payment due',
  body: 'You owe ₹150.00 for the ride to NMIMS.',
  notification_id: '10000000-0000-4000-8000-000000000001',
  notification_type: 'payment_due',
  ride_id: '20000000-0000-4000-8000-000000000001',
};

describe('handlePushDispatch (VROAM-26: no Supabase needed)', () => {
  it('claims, sends and records through the database functions', async () => {
    let queued = [DELIVERY];
    const rpc = jest.fn(async (fn: string, _args: Record<string, unknown>) => {
      if (fn === 'claim_push_receipts') return { data: [], error: null };
      if (fn !== 'claim_push_deliveries') return { data: 1, error: null };
      const claimed = queued;
      queued = [];
      return { data: claimed, error: null };
    });
    const fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ status: 'ok', id: 'ticket-1' }] }),
    });
    const response = await handlePushDispatch(post(), {
      database: { rpc },
      accessToken: undefined,
      fetch,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ claimed: 1, sent: 1 });
    expect(rpc).toHaveBeenCalledWith('claim_push_deliveries', { p_limit: expect.any(Number) });
    expect(rpc).toHaveBeenCalledWith('record_push_tickets', {
      p_results: [expect.objectContaining({ delivery_id: DELIVERY.delivery_id, outcome: 'ok' })],
    });
    expect(rpc).toHaveBeenCalledWith('claim_push_receipts', { p_limit: expect.any(Number) });
  });

  it('refuses other methods, and reports a database failure without details', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: '42501' } });
    const deps = { database: { rpc }, accessToken: undefined, fetch: jest.fn() };
    expect((await handlePushDispatch(new Request('https://x.invalid'), deps)).status).toBe(405);
    expect(rpc).not.toHaveBeenCalled();
    const failed = await handlePushDispatch(post(), deps);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'dispatch_failed' });
    expect(logged).toHaveBeenCalledWith(
      'push-dispatch run failed:',
      expect.stringMatching(/42501/),
    );
    logged.mockRestore();
  });
});
