import {
  isExactPopularMatch,
  isValidPoint,
  matchPopular,
  pointFrom,
  roundPoint,
  validatePlaceName,
  type PlaceSuggestion,
} from '../places';

const place = (name: string, address: string | null = null): PlaceSuggestion => ({
  key: name,
  name,
  address,
  point: { lat: 19, lng: 72.8 },
  source: 'popular',
});
const popular = [
  place('VJTI Campus', 'Matunga, Mumbai'),
  place('Andheri West', 'Masjid Galli, Andheri West'),
  place('Borivali East'),
];

describe('places', () => {
  it('validates complete, in-range points only', () => {
    expect(isValidPoint({ lat: 19.02, lng: 72.85 })).toBe(true);
    expect(isValidPoint({ lat: -90, lng: 180 })).toBe(true);
    for (const bad of [
      null,
      {},
      { lat: 19 },
      { lat: 91, lng: 0 },
      { lat: 0, lng: -181 },
      { lat: Number.NaN, lng: 0 },
      { lat: '19', lng: 72 },
    ]) {
      expect(isValidPoint(bad)).toBe(false);
    }
  });

  it('reads database pairs, including numeric strings, and rejects partial pairs', () => {
    expect(pointFrom(19.022978, 72.856978)).toEqual({ lat: 19.022978, lng: 72.856978 });
    expect(pointFrom('19.022978', '72.856978')).toEqual({ lat: 19.022978, lng: 72.856978 });
    expect(pointFrom(19, null)).toBeNull();
    expect(pointFrom(null, null)).toBeNull();
    expect(pointFrom('', '')).toBeNull();
  });

  it('rounds to the 6 decimal places the database stores', () => {
    expect(roundPoint({ lat: 19.0229784999, lng: 72.8569785001 })).toEqual({
      lat: 19.022978,
      lng: 72.856979,
    });
  });

  it('matches popular places by name or address, ignoring case and spacing', () => {
    expect(matchPopular(popular, '')).toHaveLength(3);
    expect(matchPopular(popular, '  vjti ').map((p) => p.name)).toEqual(['VJTI Campus']);
    expect(matchPopular(popular, 'masjid').map((p) => p.name)).toEqual(['Andheri West']);
    expect(matchPopular(popular, 'bandra')).toEqual([]);
  });

  it('treats only an exact popular name as a match that skips the address search', () => {
    expect(isExactPopularMatch(popular, 'vjti  campus')).toBe(true);
    expect(isExactPopularMatch(popular, 'VJTI')).toBe(false);
    expect(isExactPopularMatch(popular, '')).toBe(false);
  });

  it('requires a place name of 1-120 characters', () => {
    expect(validatePlaceName('  ')).toMatch(/Enter a name/);
    expect(validatePlaceName('x'.repeat(121))).toMatch(/120/);
    expect(validatePlaceName('VJTI main gate')).toBeNull();
  });
});
