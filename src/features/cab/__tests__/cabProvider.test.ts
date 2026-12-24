import { Linking } from 'react-native';

import { openCabApp, uber } from '../cabProvider';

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

describe('Uber link', () => {
  const original = process.env.EXPO_PUBLIC_UBER_CLIENT_ID;
  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_UBER_CLIENT_ID;
    else process.env.EXPO_PUBLIC_UBER_CLIENT_ID = original;
  });
  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_UBER_CLIENT_ID;
  });

  it('sends both exact pins with six decimals and the place names', () => {
    const link = uber.link(MATUNGA, ANDHERI);
    expect(link).toBe(
      'uber://?action=setPickup' +
        '&pickup%5Blatitude%5D=19.018139&pickup%5Blongitude%5D=72.844519&pickup%5Bnickname%5D=Matunga%20East' +
        '&dropoff%5Blatitude%5D=19.119674&dropoff%5Blongitude%5D=72.846351&dropoff%5Bnickname%5D=Andheri%20West',
    );
  });

  it('never mixes up the pickup and the drop-off', () => {
    const p = Object.fromEntries(params(uber.link(ANDHERI, MATUNGA)));
    expect(p['pickup[latitude]']).toBe('19.119674');
    expect(p['dropoff[latitude]']).toBe('19.018139');
    expect(p['pickup[nickname]']).toBe('Andheri West');
    expect(p['dropoff[nickname]']).toBe('Matunga East');
  });

  it('sends only the name for a place without a pin, never a guessed point', () => {
    const link = uber.link(MATUNGA, { name: 'Andheri West', point: null });
    expect(params(link)).toEqual([
      ['action', 'setPickup'],
      ['pickup[latitude]', '19.018139'],
      ['pickup[longitude]', '72.844519'],
      ['pickup[nickname]', 'Matunga East'],
      ['dropoff[nickname]', 'Andheri West'],
      ['dropoff[formatted_address]', 'Andheri West'],
    ]);
  });

  it('sends names only when neither place has a pin', () => {
    const keys = params(
      uber.link({ name: 'Borivali East', point: null }, { name: 'VJTI', point: null }),
    ).map(([key]) => key);
    expect(keys).toEqual([
      'action',
      'pickup[nickname]',
      'pickup[formatted_address]',
      'dropoff[nickname]',
      'dropoff[formatted_address]',
    ]);
  });

  it('encodes spaces, symbols and non-English letters so the name arrives unchanged', () => {
    const name = 'Café & Chai #2 — माटुंगा 50%?=';
    const link = uber.link({ name: `  ${name} `, point: MATUNGA.point }, ANDHERI);
    expect(link).not.toMatch(/[ #é—]|मा/u);
    expect(link.slice('uber://?'.length)).not.toContain('?');
    expect(link.split('&')).toHaveLength(7);
    expect(Object.fromEntries(params(link))['pickup[nickname]']).toBe(name);
  });

  it('rounds to six decimals', () => {
    const p = Object.fromEntries(
      params(uber.link({ name: 'X', point: { lat: 19.0181394999, lng: 72.8445186 } }, ANDHERI)),
    );
    expect(p['pickup[latitude]']).toBe('19.018139');
    expect(p['pickup[longitude]']).toBe('72.844519');
  });

  it('adds the public client id only when one is set and well formed', () => {
    process.env.EXPO_PUBLIC_UBER_CLIENT_ID = 'abc_DEF-123';
    expect(params(uber.link(MATUNGA, ANDHERI))[1]).toEqual(['client_id', 'abc_DEF-123']);
    process.env.EXPO_PUBLIC_UBER_CLIENT_ID = 'bad id&x=1';
    expect(params(uber.link(MATUNGA, ANDHERI)).map(([key]) => key)).not.toContain('client_id');
    process.env.EXPO_PUBLIC_UBER_CLIENT_ID = '';
    expect(params(uber.link(MATUNGA, ANDHERI)).map(([key]) => key)).not.toContain('client_id');
  });

  it('carries nothing but the two places', () => {
    const keys = params(uber.link(MATUNGA, ANDHERI)).map(([key]) => key);
    for (const key of keys) {
      expect(key).toMatch(
        /^(action|(pickup|dropoff)\[(latitude|longitude|nickname|formatted_address)\])$/,
      );
    }
  });
});

describe('openCabApp', () => {
  it('reports that the app opened, which never means a cab was booked', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
    expect(await openCabApp(uber, MATUNGA, ANDHERI)).toBe('opened');
    expect(open).toHaveBeenCalledWith(uber.link(MATUNGA, ANDHERI));
  });

  it('reports unavailable when the app is missing or fails to open', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('No app'));
    expect(await openCabApp(uber, MATUNGA, ANDHERI)).toBe('unavailable');
  });
});
