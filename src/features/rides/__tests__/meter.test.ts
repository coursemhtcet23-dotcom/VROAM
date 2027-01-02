import { meterDue, meterPerson, meterRide } from '../../../../jest/rideFixtures';
import { dueTotal, listNames, othersInAuto, parseMeterRide, stopLine } from '../meter';
import { createRidesRepository, toRideError } from '../ridesRepository';

const person = (overrides: Record<string, unknown> = {}) => ({
  member_id: 'm-a',
  name: 'Asha',
  photo_url: null,
  state: 'on',
  is_me: false,
  is_creator: false,
  is_collector: false,
  is_proposed: false,
  share_paise: null,
  ...overrides,
});
const due = (overrides: Record<string, unknown> = {}) => ({
  id: 'due-1',
  direction: 'owed_to_you',
  name: 'Asha',
  share_paise: 3000,
  passed_on_paise: 0,
  status: 'unpaid',
  method: null,
  upi_available: false,
  ...overrides,
});
/** As get_meter_ride returns it for the creator. */
const row = (overrides: Record<string, unknown> = {}) => ({
  flow: 'meter',
  ride_status: 'in_progress',
  can_switch: false,
  version: 2,
  last_paise: 9000,
  previous_paise: 0,
  started: true,
  fare_paise: null,
  held_paise: 0,
  can_correct: true,
  can_undo: true,
  proposal_accepted: false,
  people: [
    person({ member_id: 'm-c', name: 'Chirag', is_me: true, is_creator: true, is_collector: true }),
    person({ state: 'off' }),
  ],
  stops: [{ seq: 1, amount_paise: 9000, estimated: false, final: false, off: ['m-a'], on: [] }],
  dues: [due()],
  ...overrides,
});

describe('parseMeterRide', () => {
  it('reads a ride under way', () => {
    expect(parseMeterRide(row())).toMatchObject({
      flow: 'meter',
      version: 2,
      me: { memberId: 'm-c' },
      collector: { name: 'Chirag' },
      dues: [{ id: 'due-1', sharePaise: 3000 }],
      stops: [{ offIds: ['m-a'] }],
    });
  });

  it('reads a ride with one total fare', () => {
    expect(parseMeterRide({ flow: 'total', ride_status: 'in_progress', can_switch: true })).toEqual(
      { flow: 'total', rideStatus: 'in_progress', canSwitch: true },
    );
  });

  it('accepts an ended ride only if the shares add up to the fare', () => {
    const ended = (asha: number) =>
      row({
        ride_status: 'completed',
        fare_paise: 20000,
        people: [
          person({ member_id: 'm-c', is_me: true, is_collector: true, share_paise: 15500 }),
          person({ state: 'off', share_paise: asha }),
        ],
      });
    expect(parseMeterRide(ended(4500))).toMatchObject({ farePaise: 20000 });
    expect(parseMeterRide(ended(4499))).toBeNull();
  });

  it.each([
    ['nobody being you', { people: [person({ is_collector: true })] }],
    ['nobody paying the driver', { people: [person({ is_me: true })] }],
    [
      'two people paying the driver',
      { people: [person({ is_me: true, is_collector: true }), person({ is_collector: true })] },
    ],
    [
      'an unknown state',
      { people: [person({ is_me: true, is_collector: true, state: 'asleep' })] },
    ],
    ['a negative amount', { dues: [due({ share_paise: -1 })] }],
    ['a fractional amount', { last_paise: 90.5 }],
    ['an unknown payment status', { dues: [due({ status: 'paid' })] }],
    ['an unknown flow', { flow: 'guess' }],
    ['a missing version', { version: null }],
  ])('refuses %s', (_label, overrides) => {
    expect(parseMeterRide(row(overrides))).toBeNull();
  });
});

describe('meter wording', () => {
  it('lists names and describes stops', () => {
    expect(listNames(['Asha'])).toBe('Asha');
    expect(listNames(['Asha', 'Bina', 'Dev'])).toBe('Asha, Bina and Dev');
    const ride = meterRide('m-a');
    const stop = {
      seq: 1,
      amountPaise: 9000,
      estimated: false,
      final: false,
      offIds: ['m-a'],
      onIds: ['m-b'],
    };
    expect(stopLine(ride, stop)).toBe('Bina got in · You got off');
    expect(stopLine(ride, { ...stop, final: true })).toBe('End of ride');
  });

  it('counts only other people still in the auto, and the whole amount', () => {
    const ride = meterRide('m-c', {
      people: [
        meterPerson({ memberId: 'm-c', isCollector: true }),
        meterPerson({ state: 'off' }),
        meterPerson({ memberId: 'm-b' }),
      ],
    });
    expect(othersInAuto(ride).map((p) => p.memberId)).toEqual(['m-b']);
    expect(dueTotal(meterDue({ sharePaise: 6000, passedOnPaise: 3000 }))).toBe(9000);
  });
});

describe('meter repository calls', () => {
  const ok = (data: unknown) => jest.fn().mockResolvedValue({ data, error: null });
  const failing = (code: string) =>
    jest.fn().mockResolvedValue({ data: null, error: { code, message: '' } });
  const repo = (rpc: jest.Mock) => createRidesRepository({ rpc });
  const input = { rideId: 'r1', requestKey: 'k1', version: 3, amountPaise: 9000 };
  const args = { p_ride_id: 'r1', p_client_id: 'k1', p_version: 3, p_amount_paise: 9000 };

  it('sends each change with its key and version', async () => {
    const rpc = ok('recorded');
    await repo(rpc).recordMeterStop({ ...input, offIds: ['m-a'], onIds: [], estimated: true });
    expect(rpc).toHaveBeenLastCalledWith('record_meter_stop', {
      ...args,
      p_off: ['m-a'],
      p_on: [],
      p_estimated: true,
    });
    await repo(rpc).handOverCollector({
      ...input,
      alsoOffIds: [],
      nextMemberId: 'm-b',
      agreedInPerson: true,
    });
    expect(rpc).toHaveBeenLastCalledWith('hand_over_collector', {
      ...args,
      p_also_off: [],
      p_next_member_id: 'm-b',
      p_agreed_in_person: true,
    });
    await repo(rpc).takeOverCollector(input);
    expect(rpc).toHaveBeenLastCalledWith('take_over_collector', args);
    const finish = ok('completed');
    expect(await repo(finish).finishMeterRide(input)).toEqual({ ok: true, data: 'completed' });
    expect(finish).toHaveBeenCalledWith('finish_meter_ride', {
      p_ride_id: 'r1',
      p_client_id: 'k1',
      p_version: 3,
      p_fare_paise: 9000,
    });
  });

  it('refuses answers it doesn’t know, and never returns a malformed UPI ID', async () => {
    expect(
      await repo(ok('maybe')).recordMeterStop({
        ...input,
        offIds: [],
        onIds: [],
        estimated: false,
      }),
    ).toMatchObject({ ok: false });
    expect(await repo(ok('paid')).confirmMeterDue('d1')).toMatchObject({ ok: false });
    expect(await repo(ok(row({ version: 'x' }))).getMeterRide('r1')).toMatchObject({ ok: false });
    const bad = {
      payment_id: 'd1',
      payee_upi_id: 'not a upi id',
      payee_name: 'C',
      amount: '30.00',
      note: '',
    };
    expect(await repo(ok([bad])).startMeterUpiPayment('d1')).toMatchObject({
      error: { kind: 'upiUnavailable' },
    });
    expect(await repo(ok([bad])).getMeterQr('r1')).toMatchObject({ ok: false });
  });

  it.each([
    ['VRX01', 'meterNotActive'],
    ['VRX02', 'notCollector'],
    ['VRX03', 'rideChanged'],
    ['VRX04', 'meterAmount'],
    ['VRX05', 'meterPeople'],
    ['VRX06', 'meterCorrection'],
    ['VRX07', 'nextCollector'],
    ['VRX08', 'meterPayment'],
    ['VRX09', 'flowLocked'],
  ])('maps %s to %s', async (code, kind) => {
    expect(toRideError({ code, message: '' }).kind).toBe(kind);
    expect(await repo(failing(code)).getMeterRide('r1')).toMatchObject({
      ok: false,
      error: { kind },
    });
  });
});
