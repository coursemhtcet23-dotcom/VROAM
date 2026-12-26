import type { SupabaseClient } from '@supabase/supabase-js';

import { emptyDraft } from '../rideDraft';
import { noFilters } from '../rideFilters';
import {
  createRidesRepository,
  FEED_PAGE_SIZE,
  parseFeedRide,
  parseMyRide,
  parseRideDetail,
  toRideError,
} from '../ridesRepository';

const clientWith = (rpc: jest.Mock) => ({ rpc }) as unknown as SupabaseClient;

const draft = {
  ...emptyDraft(),
  communityIds: ['c1', 'c2'],
  audienceNames: ['Alpha', 'Beta'],
  origin: 'Borivali West',
  destination: 'NMIMS',
  // Made-up points, confirmed on the map (VROAM-23).
  originPoint: { lat: 19.2289, lng: 72.857208 },
  destinationPoint: { lat: 19.022978, lng: 72.856978 },
  departure: new Date('2026-12-22T02:15:00.000Z'),
  meetingPoint: 'Gate 1',
};

const row = {
  id: 'r1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure_time: '2026-12-22T02:15:00+00:00',
  seats_limit: 4,
  ride_type: 'cab',
  split_method: 'equal',
  meeting_point: null,
  notes: null,
  status: 'open',
  filled_seats: 1,
  audience_names: ['Alpha'],
};

describe('toRideError', () => {
  it.each([
    ['VRR01', 'route'],
    ['VRR02', 'departure'],
    ['VRR03', 'seats'],
    ['VRR04', 'audience'],
    ['VRR05', 'splitMethod'],
    ['VRR06', 'rideType'],
    ['VRR07', 'details'],
    ['VRR10', 'notFound'],
    ['VRU01', 'accountRestricted'],
    ['VRU02', 'otherAccountRestricted'],
    ['P0002', 'profileMissing'],
    ['28000', 'sessionExpired'],
    ['XX000', 'unknown'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });

  it('asks for the phone number and UPI ID when the database says they are missing (VROAM-25)', () => {
    const error = toRideError({
      code: 'P0002',
      message: 'Add your phone number and UPI ID first',
      hint: 'VRK01',
    });
    expect(error).toEqual({
      kind: 'contactMissing',
      message:
        'Add your phone number and UPI ID first. They’re required to post a ride or request a seat.',
    });
  });
});

describe('createRidesRepository', () => {
  it('sends the draft with the request key, the departure as a UTC instant, and no creator id', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: 'r1', error: null });
    const result = await createRidesRepository(clientWith(rpc)).createRide({
      requestKey: 'key-1',
      draft,
    });

    expect(result).toEqual({ ok: true, data: 'r1' });
    const [fn, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(fn).toBe('create_ride_with_locations');
    expect(args).toEqual({
      p_client_request_id: 'key-1',
      p_origin: 'Borivali West',
      p_destination: 'NMIMS',
      p_departure_time: '2026-12-22T02:15:00.000Z',
      p_seats_limit: 4,
      p_ride_type: 'cab',
      p_split_method: 'equal',
      p_meeting_point: 'Gate 1',
      p_notes: '',
      p_community_ids: ['c1', 'c2'],
      p_origin_lat: 19.2289,
      p_origin_lng: 72.857208,
      p_destination_lat: 19.022978,
      p_destination_lng: 72.856978,
    });
    expect(Object.keys(args).some((k) => /creator|gender/.test(k))).toBe(false);
  });

  it('never posts a ride without both pins, and never calls the text-only function (VROAM-23)', async () => {
    const rpc = jest.fn();
    const repository = createRidesRepository(clientWith(rpc));
    for (const missing of [
      { originPoint: null },
      { destinationPoint: null },
      { originPoint: null, destinationPoint: null },
    ]) {
      const result = await repository.createRide({
        requestKey: 'k',
        draft: { ...draft, ...missing },
      });
      expect(result).toMatchObject({ ok: false, error: { kind: 'location' } });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('sends a seat request’s pins and the notice flags, always through the pinned function, and maps a refused pin', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValueOnce({ data: [{ request_id: 'q1', status: 'pending' }], error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'VRG01', message: 'Please update VROAM' },
      });
    const repository = createRidesRepository(clientWith(rpc));
    const base = {
      requestKey: 'k',
      rideId: 'r1',
      origin: 'Kandivali',
      destination: 'VJTI',
      originPoint: { lat: 19.2041, lng: 72.8514 },
      destinationPoint: { lat: 19.022978, lng: 72.856978 },
    };
    await repository.requestToJoin({ ...base, shareNoticeShown: true, cabNoticeShown: true });
    const bad = await repository.requestToJoin(base);

    expect(rpc.mock.calls[0]).toEqual([
      'request_to_join_with_cab_notice',
      {
        p_client_request_id: 'k',
        p_ride_id: 'r1',
        p_origin: 'Kandivali',
        p_destination: 'VJTI',
        p_origin_lat: 19.2041,
        p_origin_lng: 72.8514,
        p_destination_lat: 19.022978,
        p_destination_lng: 72.856978,
        p_share_notice_shown: true,
        p_cab_notice_shown: true,
      },
    ]);
    // Without the notices (no caller leaves them out today) both flags are sent as false.
    expect(rpc.mock.calls[1]).toEqual([
      'request_to_join_with_cab_notice',
      expect.objectContaining({ p_share_notice_shown: false, p_cab_notice_shown: false }),
    ]);
    expect(rpc.mock.calls.some(([fn]) => fn === 'request_to_join')).toBe(false);
    expect(bad).toMatchObject({ ok: false, error: { kind: 'location' } });
    if (!bad.ok) expect(bad.error.message).not.toMatch(/update/i);
  });

  it('maps a rejected audience', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRR04', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).createRide({
      requestKey: 'k',
      draft,
    });
    expect(result).toMatchObject({ ok: false, error: { kind: 'audience' } });
  });

  it('reads back the persisted ride', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [row], error: null });
    const result = await createRidesRepository(clientWith(rpc)).getMyRide('r1');
    expect(rpc).toHaveBeenCalledWith('get_my_ride', { p_ride_id: 'r1' });
    expect(result).toMatchObject({
      ok: true,
      data: { id: 'r1', filledSeats: 1, meetingPoint: null, audienceNames: ['Alpha'] },
    });
    if (result.ok) expect(result.data.departure.toISOString()).toBe('2026-12-22T02:15:00.000Z');
  });
});

describe('parseMyRide', () => {
  it.each([
    ['a bad date', { departure_time: 'soon' }],
    ['an unknown status', { status: 'draft' }],
    ['non-string audience names', { audience_names: [1] }],
  ])('rejects %s', (_label, overrides) => {
    expect(parseMyRide({ ...row, ...overrides })).toBeNull();
  });
});

const feedRow = {
  id: 'r1',
  origin: 'Borivali West',
  destination: 'NMIMS',
  departure_time: '2026-12-22T02:15:00.123456+00:00',
  seats_limit: 4,
  ride_type: 'cab',
  split_method: 'equal',
  filled_seats: '2',
  creator_name: 'Dhruv Shah',
  creator_photo_url: null,
  is_creator: false,
  audience_names: ['Alpha'],
};

const detailRow = {
  ...feedRow,
  status: 'open',
  notes: 'Two bags',
  meeting_point: null,
  viewer_role: 'community',
  availability: 'open',
  joinable: true,
};

describe('discovery errors', () => {
  it.each([
    ['VRR11', 'notMember'],
    ['VRR12', 'filters'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });
});

describe('listCommunityRides', () => {
  const now = new Date(2026, 11, 21, 9, 0);

  it('sends filters and cursor without any user id', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [], error: null });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      { search: '  Andheri ', day: 'tomorrow', rideType: 'auto', minSeats: 2 },
      { afterDeparture: '2026-12-22T02:15:00.123456+00:00', afterId: 'r0' },
      now,
    );

    expect(result).toEqual({ ok: true, data: { rides: [], nextCursor: null } });
    expect(rpc).toHaveBeenCalledWith('list_community_rides', {
      p_community_id: 'c1',
      p_search: 'Andheri',
      p_departure_from: new Date(2026, 11, 22).toISOString(),
      p_departure_before: new Date(2026, 11, 23).toISOString(),
      p_ride_type: 'auto',
      p_min_seats: 2,
      p_after_departure: '2026-12-22T02:15:00.123456+00:00',
      p_after_id: 'r0',
      p_limit: FEED_PAGE_SIZE,
    });
  });

  it('sends nulls when there are no filters', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [], error: null });
    await createRidesRepository(clientWith(rpc)).listCommunityRides('c1', noFilters, null, now);
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_search: null,
      p_departure_from: null,
      p_departure_before: null,
      p_ride_type: null,
      p_min_seats: null,
      p_after_departure: null,
      p_after_id: null,
    });
  });

  it('parses rides and returns a cursor with the raw departure only for a full page', async () => {
    const rows = Array.from({ length: FEED_PAGE_SIZE }, (_, i) => ({ ...feedRow, id: `r${i}` }));
    const rpc = jest.fn().mockResolvedValue({ data: rows, error: null });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      noFilters,
      null,
    );

    if (!result.ok) throw new Error('expected ok');
    expect(result.data.rides[0]).toMatchObject({
      id: 'r0',
      filledSeats: 2,
      creatorName: 'Dhruv Shah',
      creatorPhotoUrl: null,
      isCreator: false,
      audienceNames: ['Alpha'],
    });
    expect(result.data.nextCursor).toEqual({
      afterDeparture: '2026-12-22T02:15:00.123456+00:00',
      afterId: `r${FEED_PAGE_SIZE - 1}`,
    });
  });

  it('fails the page instead of showing a malformed ride', async () => {
    const rpc = jest
      .fn()
      .mockResolvedValue({ data: [feedRow, { ...feedRow, seats_limit: 'four' }], error: null });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      noFilters,
      null,
    );
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });

  it('maps a membership refusal', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRR11', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).listCommunityRides(
      'c1',
      noFilters,
      null,
    );
    expect(result).toMatchObject({ ok: false, error: { kind: 'notMember' } });
  });
});

describe('getRide', () => {
  it('reads one visible ride with its joinability', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [detailRow], error: null });
    const result = await createRidesRepository(clientWith(rpc)).getRide('r1');

    expect(rpc).toHaveBeenCalledWith('get_ride', { p_ride_id: 'r1' });
    expect(result).toMatchObject({
      ok: true,
      data: {
        id: 'r1',
        notes: 'Two bags',
        meetingPoint: null,
        viewerRole: 'community',
        availability: 'open',
        joinable: true,
        isCreator: false,
      },
    });
  });

  it('marks the creator from the viewer role', () => {
    expect(
      parseRideDetail({ ...detailRow, viewer_role: 'creator', meeting_point: 'Gate 1' }),
    ).toMatchObject({ isCreator: true, meetingPoint: 'Gate 1' });
  });

  it.each([
    ['availability', { availability: 'maybe' }],
    ['viewer role', { viewer_role: 'admin' }],
    ['joinable', { joinable: 'yes' }],
    ['status', { status: 'unknown' }],
  ])('rejects an unknown %s', (_label, patch) => {
    expect(parseRideDetail({ ...detailRow, ...patch })).toBeNull();
  });

  it('accepts the legacy other ride type from the schema', () => {
    expect(parseFeedRide({ ...feedRow, ride_type: 'other' })?.rideType).toBe('other');
  });

  it('maps a hidden or missing ride to notFound', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRR10', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).getRide('r1');
    expect(result).toMatchObject({ ok: false, error: { kind: 'notFound' } });
  });
});

describe('fares', () => {
  const fareRow = (overrides: Record<string, unknown> = {}) => ({
    member_id: 'm1',
    display_name: 'Dhruv Shah',
    photo_url: null,
    is_creator: true,
    is_viewer: true,
    share_position: 1,
    distance_hundredths: null,
    total_distance_hundredths: null,
    amount_paise: 68400,
    fare_paise: 68400,
    split_method: 'equal',
    calculation_version: 'fare-v1',
    finalized: false,
    ...overrides,
  });

  it.each([
    ['VRF01', 'fareAmount'],
    ['VRF02', 'fareNotReady'],
    ['VRF03', 'fareFinalized'],
    ['VRF04', 'distanceMissing'],
    ['VRF05', 'fareLocked'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });

  it('previews with the ride id and integer paise only', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [fareRow()], error: null });
    const result = await createRidesRepository(clientWith(rpc)).previewRideFare('r1', 68400);
    expect(rpc).toHaveBeenCalledWith('preview_ride_fare', { p_ride_id: 'r1', p_fare_paise: 68400 });
    expect(result).toMatchObject({ ok: true, data: { farePaise: 68400, finalized: false } });
  });

  it('refuses a preview for a different amount than asked', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [fareRow()], error: null });
    const result = await createRidesRepository(clientWith(rpc)).previewRideFare('r1', 70000);
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } });
  });

  it('finalizes and accepts the idempotent repeat', async () => {
    for (const status of ['finalized', 'already_finalized']) {
      const rpc = jest.fn().mockResolvedValue({ data: status, error: null });
      const result = await createRidesRepository(clientWith(rpc)).finalizeRideFare('r1', 68400);
      expect(rpc).toHaveBeenCalledWith('finalize_ride_fare', {
        p_ride_id: 'r1',
        p_fare_paise: 68400,
      });
      expect(result).toEqual({ ok: true, data: status });
    }
  });

  it('maps a missing-distance refusal', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: 'VRF04', message: '' } });
    const result = await createRidesRepository(clientWith(rpc)).finalizeRideFare('r1', 68400);
    expect(result).toMatchObject({ ok: false, error: { kind: 'distanceMissing' } });
  });

  it('reads the committed split, or null before the fare is entered', async () => {
    const empty = jest.fn().mockResolvedValue({ data: [], error: null });
    expect(await createRidesRepository(clientWith(empty)).getRideFare('r1')).toEqual({
      ok: true,
      data: null,
    });
    const stored = jest
      .fn()
      .mockResolvedValue({ data: [fareRow({ finalized: true })], error: null });
    expect(await createRidesRepository(clientWith(stored)).getRideFare('r1')).toMatchObject({
      ok: true,
      data: { finalized: true, shares: [{ amountPaise: 68400 }] },
    });
    expect(stored).toHaveBeenCalledWith('get_ride_fare', { p_ride_id: 'r1' });
  });

  it('never shows an unconfirmed or inconsistent split as committed', async () => {
    for (const data of [
      [fareRow({ finalized: false })],
      [fareRow({ finalized: true, amount_paise: 1 })],
    ]) {
      const rpc = jest.fn().mockResolvedValue({ data, error: null });
      expect(await createRidesRepository(clientWith(rpc)).getRideFare('r1')).toMatchObject({
        ok: false,
        error: { kind: 'unknown' },
      });
    }
  });
});

describe('settlement', () => {
  const repo = (rpc: jest.Mock) => createRidesRepository(clientWith(rpc));
  const ok = (data: unknown) => jest.fn().mockResolvedValue({ data, error: null });

  it.each([
    ['VRP01', 'notPayer'],
    ['VRP02', 'notSettling'],
    ['VRP03', 'upiUnavailable'],
    ['VRP04', 'paymentMethod'],
    ['VRP05', 'paymentChange'],
    ['VRP06', 'paymentsOutstanding'],
    ['VRP07', 'paymentMismatch'],
    ['VRP08', 'paymentHistory'],
  ])('maps %s to %s', (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
  });

  it('reads no payment as null and refuses more than one row', async () => {
    expect(await repo(ok([])).getMyPayment('r1')).toEqual({ ok: true, data: null });
    const row = {
      fare_share_id: 's1',
      amount_paise: 100,
      fare_paise: 300,
      owed_to_creator_paise: 200,
      creator_name: 'Dhruv',
      creator_photo_url: null,
      payment_id: null,
      status: 'unpaid',
      method: null,
      reported_at: null,
      confirmed_at: null,
      payee_upi_available: false,
      ride_status: 'awaiting_settlement',
    };
    const rpc = ok([row]);
    expect(await repo(rpc).getMyPayment('r1')).toMatchObject({
      ok: true,
      data: { amountPaise: 100 },
    });
    expect(rpc).toHaveBeenCalledWith('get_my_payment', { p_ride_id: 'r1' });
    expect(await repo(ok([row, row])).getMyPayment('r1')).toMatchObject({ ok: false });
  });

  it('treats a malformed UPI handoff as UPI unavailable', async () => {
    const rpc = ok([
      { payment_id: 'p1', payee_upi_id: 'bad@@id', payee_name: 'D', amount: '1.00', note: '' },
    ]);
    expect(await repo(rpc).startUpiPayment('r1')).toMatchObject({
      ok: false,
      error: { kind: 'upiUnavailable' },
    });
    expect(rpc).toHaveBeenCalledWith('start_upi_payment', { p_ride_id: 'r1' });
  });

  it('passes the ride, method and payment ids the database expects', async () => {
    const report = ok('payer_reported');
    expect(await repo(report).reportPayment('r1', 'cash')).toEqual({
      ok: true,
      data: 'payer_reported',
    });
    expect(report).toHaveBeenCalledWith('report_payment', { p_ride_id: 'r1', p_method: 'cash' });

    const cancel = ok('cancelled');
    await repo(cancel).cancelPayment('r1');
    expect(cancel).toHaveBeenCalledWith('cancel_payment', { p_ride_id: 'r1' });

    const confirm = ok('confirmed');
    expect(await repo(confirm).confirmPayment('p1')).toEqual({ ok: true, data: 'confirmed' });
    expect(confirm).toHaveBeenCalledWith('confirm_payment', { p_payment_id: 'p1' });

    const dispute = ok('disputed');
    await repo(dispute).disputePayment('p1');
    expect(dispute).toHaveBeenCalledWith('dispute_payment', { p_payment_id: 'p1' });

    const complete = ok('completed');
    expect(await repo(complete).completeRide('r1')).toEqual({ ok: true, data: 'completed' });
    expect(complete).toHaveBeenCalledWith('complete_ride', { p_ride_id: 'r1' });
  });

  it('refuses unexpected statuses and maps refusals', async () => {
    expect(await repo(ok('paid')).reportPayment('r1', 'upi')).toMatchObject({ ok: false });
    const refused = jest
      .fn()
      .mockResolvedValue({ data: null, error: { code: 'VRP06', message: '' } });
    expect(await repo(refused).completeRide('r1')).toMatchObject({
      ok: false,
      error: { kind: 'paymentsOutstanding' },
    });
  });

  it('refuses a dashboard whose totals do not reconcile', async () => {
    const rpc = ok({
      ride_status: 'awaiting_settlement',
      fare_entered: true,
      fare_paise: 300,
      creator_share_paise: 100,
      owed_paise: 200,
      reported_paise: 0,
      collected_paise: 200,
      disputed_paise: 0,
      remaining_paise: 0,
      can_complete: true,
      payments: [
        {
          fare_share_id: 's1',
          payment_id: 'p1',
          rider_name: 'A',
          rider_photo_url: null,
          amount_paise: 200,
          status: 'payer_reported',
          method: 'upi',
          reported_at: null,
          confirmed_at: null,
        },
      ],
    });
    expect(await repo(rpc).getSettlement('r1')).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    });
    expect(rpc).toHaveBeenCalledWith('get_settlement', { p_ride_id: 'r1' });
  });

  describe('getPaymentQr', () => {
    const qrRow = (overrides: Record<string, unknown> = {}) => ({
      fare_share_id: 's1',
      rider_name: 'Asha Rao',
      payee_upi_id: 'dhruv.test@oksbi',
      payee_name: 'Dhruv Shah',
      amount: '268.05',
      note: 'VROAM ride share',
      ...overrides,
    });

    it('reads every rider’s QR row for the ride', async () => {
      const rpc = ok([
        qrRow(),
        qrRow({ fare_share_id: 's2', rider_name: 'Kabir', amount: '10.00' }),
      ]);
      const result = await repo(rpc).getPaymentQr('r1');
      expect(result).toMatchObject({
        ok: true,
        data: [
          { fareShareId: 's1', riderName: 'Asha Rao', amount: '268.05' },
          { fareShareId: 's2', riderName: 'Kabir', amount: '10.00' },
        ],
      });
      expect(rpc).toHaveBeenCalledWith('get_payment_qr', { p_ride_id: 'r1' });
    });

    it('reads no rows as nobody to pay', async () => {
      expect(await repo(ok([])).getPaymentQr('r1')).toEqual({ ok: true, data: [] });
    });

    it('never shows a QR when any row is malformed', async () => {
      const rpc = ok([qrRow(), qrRow({ payee_upi_id: 'not a upi id' })]);
      expect(await repo(rpc).getPaymentQr('r1')).toMatchObject({
        ok: false,
        error: { kind: 'unknown' },
      });
      expect(await repo(ok(null)).getPaymentQr('r1')).toMatchObject({ ok: false });
    });

    it.each([
      ['VRP03', 'upiUnavailable'],
      ['VRP02', 'notSettling'],
      ['VRR10', 'notFound'],
    ])('maps %s to %s', async (code, kind) => {
      const rpc = jest.fn().mockResolvedValue({ data: null, error: { code, message: '' } });
      expect(await repo(rpc).getPaymentQr('r1')).toMatchObject({ ok: false, error: { kind } });
    });
  });
});

describe('notifications and history', () => {
  const repo = (rpc: jest.Mock) => createRidesRepository(clientWith(rpc));
  const ok = (data: unknown) => jest.fn().mockResolvedValue({ data, error: null });
  const notificationRow = (i: number) => ({
    id: `n${i}`,
    type: 'ride_started',
    title: 'Ride started',
    message: 'Dhruv started the ride to NMIMS.',
    entity_type: 'ride',
    entity_id: 'r1',
    ride_id: 'r1',
    read_at: null,
    created_at: `2026-12-22T09:00:00.12345${i % 10}+00:00`,
  });

  it('pages notifications with the exact last created_at as the cursor', async () => {
    const full = ok(Array.from({ length: 20 }, (_, i) => notificationRow(i)));
    const page = await repo(full).listNotifications(null);
    expect(full).toHaveBeenCalledWith('list_my_notifications', {
      p_limit: 20,
      p_before_created_at: null,
      p_before_id: null,
    });
    expect(page).toMatchObject({
      ok: true,
      data: {
        nextCursor: { beforeCreatedAt: '2026-12-22T09:00:00.123459+00:00', beforeId: 'n19' },
      },
    });

    const last = ok([notificationRow(1)]);
    const end = await repo(last).listNotifications({ beforeCreatedAt: 'x', beforeId: 'n19' });
    expect(last).toHaveBeenCalledWith('list_my_notifications', {
      p_limit: 20,
      p_before_created_at: 'x',
      p_before_id: 'n19',
    });
    expect(end).toMatchObject({ ok: true, data: { nextCursor: null } });
  });

  it('refuses a page with a malformed row', async () => {
    expect(await repo(ok([notificationRow(1), { id: 1 }])).listNotifications(null)).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    });
  });

  it('marks read, maps a missing notification, and counts', async () => {
    const mark = ok('2026-12-22T10:00:00Z');
    expect(await repo(mark).markNotificationRead('n1')).toMatchObject({ ok: true });
    expect(mark).toHaveBeenCalledWith('mark_notification_read', { p_notification_id: 'n1' });
    const missing = jest
      .fn()
      .mockResolvedValue({ data: null, error: { code: 'VRN01', message: '' } });
    expect(await repo(missing).markNotificationRead('n9')).toMatchObject({
      ok: false,
      error: { kind: 'notificationNotFound' },
    });
    expect(await repo(ok(3)).countUnreadNotifications()).toEqual({ ok: true, data: 3 });
    expect(await repo(ok(-1)).countUnreadNotifications()).toMatchObject({ ok: false });
    expect(await repo(ok(4)).markAllNotificationsRead()).toEqual({ ok: true, data: 4 });
    expect(await repo(ok(2)).countCompletedRides()).toEqual({ ok: true, data: 2 });
  });

  it('passes the history scope and cursor through', async () => {
    const rides = ok([]);
    await repo(rides).listMyRides('past', { beforeDeparture: 'd', beforeId: 'r9' });
    expect(rides).toHaveBeenCalledWith('list_my_rides', {
      p_scope: 'past',
      p_limit: 20,
      p_before_departure: 'd',
      p_before_id: 'r9',
    });
    const payments = ok([]);
    expect(await repo(payments).listPaymentHistory(null)).toEqual({
      ok: true,
      data: { items: [], nextCursor: null },
    });
    expect(payments).toHaveBeenCalledWith('list_my_payment_history', {
      p_limit: 20,
      p_before_departure: null,
      p_before_id: null,
    });
  });
});
