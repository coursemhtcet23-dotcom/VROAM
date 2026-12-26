import { Linking } from 'react-native';

import { MAX_CAB_STOPS, openCabApp, uber } from '../cabProvider';

// Public places used in the phone check (decision log #25); no rider's real pin.
const MATUNGA = { name: 'Matunga East', point: { lat: 19.018139, lng: 72.844519 } };
const ANDHERI = { name: 'Andheri West', point: { lat: 19.119674, lng: 72.846351 } };

/** The link's parameters, decoded, in order. */
const params = (link: string) => {
  expect(link.startsWith('uber://?')).toBe(true);
  return link
    .slice('uber://?'.length)
    .split('&')
    .map((pair) => pair.split('=').map(decodeURIComponent) as [string, string]);
};

describe('Uber link with no stops in between (VROAM-25)', () => {
  const original = process.env.EXPO_PUBLIC_UBER_CLIENT_ID;
  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_UBER_CLIENT_ID;
    else process.env.EXPO_PUBLIC_UBER_CLIENT_ID = original;
  });
  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_UBER_CLIENT_ID;
  });

  it('uses the documented pickup and drop-off form, with both exact pins and the place names', () => {
    const link = uber.link(MATUNGA, [ANDHERI]);
    expect(link).toBe(
      'uber://?action=setPickup' +
        '&pickup%5Blatitude%5D=19.018139&pickup%5Blongitude%5D=72.844519&pickup%5Bnickname%5D=Matunga%20East' +
        '&dropoff%5Blatitude%5D=19.119674&dropoff%5Blongitude%5D=72.846351&dropoff%5Bnickname%5D=Andheri%20West',
    );
  });

  it('never mixes up the pickup and the drop-off', () => {
    const p = Object.fromEntries(params(uber.link(ANDHERI, [MATUNGA])));
    expect(p['pickup[latitude]']).toBe('19.119674');
    expect(p['dropoff[latitude]']).toBe('19.018139');
    expect(p['pickup[nickname]']).toBe('Andheri West');
    expect(p['dropoff[nickname]']).toBe('Matunga East');
  });

  it('encodes spaces, symbols and non-English letters so the name arrives unchanged', () => {
    const name = 'Café & Chai #2 — माटुंगा 50%?=';
    const link = uber.link({ name: `  ${name} `, point: MATUNGA.point }, [ANDHERI]);
    expect(link).not.toMatch(/[ #é—]|मा/u);
    expect(link.slice('uber://?'.length)).not.toContain('?');
    expect(link.split('&')).toHaveLength(7);
    expect(Object.fromEntries(params(link))['pickup[nickname]']).toBe(name);
  });

  it('rounds to six decimals', () => {
    const p = Object.fromEntries(
      params(uber.link({ name: 'X', point: { lat: 19.0181394999, lng: 72.8445186 } }, [ANDHERI])),
    );
    expect(p['pickup[latitude]']).toBe('19.018139');
    expect(p['pickup[longitude]']).toBe('72.844519');
  });

  it('adds the public client id only when one is set and well formed', () => {
    process.env.EXPO_PUBLIC_UBER_CLIENT_ID = 'abc_DEF-123';
    expect(params(uber.link(MATUNGA, [ANDHERI]))[1]).toEqual(['client_id', 'abc_DEF-123']);
    process.env.EXPO_PUBLIC_UBER_CLIENT_ID = 'bad id&x=1';
    expect(params(uber.link(MATUNGA, [ANDHERI])).map(([key]) => key)).not.toContain('client_id');
    process.env.EXPO_PUBLIC_UBER_CLIENT_ID = '';
    expect(params(uber.link(MATUNGA, [ANDHERI])).map(([key]) => key)).not.toContain('client_id');
  });

  it('carries nothing but the two places', () => {
    const keys = params(uber.link(MATUNGA, [ANDHERI])).map(([key]) => key);
    for (const key of keys) {
      expect(key).toMatch(/^(action|(pickup|dropoff)\[(latitude|longitude|nickname)\])$/);
    }
  });
});

describe('openCabApp', () => {
  it('reports that the app opened, which never means a cab was booked', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
    expect(await openCabApp(uber, MATUNGA, [ANDHERI])).toBe('opened');
    expect(open).toHaveBeenCalledWith(uber.link(MATUNGA, [ANDHERI]));
  });

  it('reports unavailable when the app is missing or fails to open', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('No app'));
    expect(await openCabApp(uber, MATUNGA, [ANDHERI])).toBe('unavailable');
  });

  it('opens the link with stops in order', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
    const stops = [{ name: 'VJTI Campus', point: { lat: 19.022978, lng: 72.856978 } }, ANDHERI];
    expect(await openCabApp(uber, MATUNGA, stops)).toBe('opened');
    expect(open).toHaveBeenCalledWith(uber.link(MATUNGA, stops));
  });

  it('throws a wrong stop count instead of reporting Uber as unavailable', async () => {
    const open = jest.spyOn(Linking, 'openURL');
    open.mockClear();
    await expect(openCabApp(uber, MATUNGA, [])).rejects.toThrow(RangeError);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('Uber link with stops in between (decision log #27)', () => {
  // Public places from the phone check; no rider's real pin.
  const BANDRA = { name: 'Bandra West', point: { lat: 19.054965, lng: 72.840104 } };
  const VJTI = { name: 'VJTI Campus', point: { lat: 19.022978, lng: 72.856978 } };
  const stopsOf = (link: string) => params(link).filter(([key]) => key !== 'action');

  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_UBER_CLIENT_ID;
  });

  it('sends the pickup and then each stop in the given order, the last being the final drop-off', () => {
    const link = uber.link(MATUNGA, [BANDRA, VJTI, ANDHERI]);
    expect(stopsOf(link)).toEqual([
      ['pickup', '{"latitude":19.018139,"longitude":72.844519,"addressLine1":"Matunga East"}'],
      ['drop[0]', '{"latitude":19.054965,"longitude":72.840104,"addressLine1":"Bandra West"}'],
      ['drop[1]', '{"latitude":19.022978,"longitude":72.856978,"addressLine1":"VJTI Campus"}'],
      ['drop[2]', '{"latitude":19.119674,"longitude":72.846351,"addressLine1":"Andheri West"}'],
    ]);
    expect(link.startsWith('uber://?action=setPickup&pickup=')).toBe(true);
  });

  it('keeps the order it is given, never sorting the stops', () => {
    const names = stopsOf(uber.link(ANDHERI, [VJTI, MATUNGA, BANDRA])).map(
      ([, value]) => (JSON.parse(value) as { addressLine1: string }).addressLine1,
    );
    expect(names).toEqual(['Andheri West', 'VJTI Campus', 'Matunga East', 'Bandra West']);
  });

  it('rounds to six decimals, trims names and encodes symbols and non-English letters', () => {
    const name = 'Café & Chai #2 — माटुंगा 50%?=';
    const link = uber.link({ name: `  ${name} `, point: { lat: 19.0181394999, lng: 72.8445186 } }, [
      VJTI,
      ANDHERI,
    ]);
    expect(link).not.toMatch(/[ #é—{}"]|मा/u);
    expect(link.slice('uber://?'.length)).not.toContain('?');
    const pickup = JSON.parse(stopsOf(link)[0]![1]) as Record<string, unknown>;
    expect(pickup).toEqual({ latitude: 19.018139, longitude: 72.844519, addressLine1: name });
  });

  it('accepts 1 to 7 places after the pickup and refuses more or none', () => {
    const seven = Array.from({ length: MAX_CAB_STOPS }, () => ANDHERI);
    expect(MAX_CAB_STOPS).toBe(7);
    expect(stopsOf(uber.link(MATUNGA, seven))).toHaveLength(8);
    // With one place after the pickup, the documented two-place form is used instead.
    expect(params(uber.link(MATUNGA, [ANDHERI])).map(([key]) => key)).toEqual([
      'action',
      'pickup[latitude]',
      'pickup[longitude]',
      'pickup[nickname]',
      'dropoff[latitude]',
      'dropoff[longitude]',
      'dropoff[nickname]',
    ]);
    expect(stopsOf(uber.link(MATUNGA, [VJTI, ANDHERI]))).toHaveLength(3);
    expect(() => uber.link(MATUNGA, [...seven, ANDHERI])).toThrow(RangeError);
    expect(() => uber.link(MATUNGA, [])).toThrow(RangeError);
  });

  it('adds the public client id only when one is set', () => {
    process.env.EXPO_PUBLIC_UBER_CLIENT_ID = 'abc_DEF-123';
    expect(params(uber.link(MATUNGA, [VJTI, ANDHERI]))[1]).toEqual(['client_id', 'abc_DEF-123']);
  });

  it('carries nothing but the places: a point and a place name each', () => {
    for (const [key, value] of stopsOf(uber.link(MATUNGA, [BANDRA, VJTI, ANDHERI]))) {
      expect(key).toMatch(/^(pickup|drop\[\d\])$/);
      expect(Object.keys(JSON.parse(value) as object)).toEqual([
        'latitude',
        'longitude',
        'addressLine1',
      ]);
    }
  });
});
