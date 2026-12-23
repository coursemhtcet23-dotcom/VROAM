import type {
  LocationRepository,
  LocationResult,
  PinAddress,
} from '../src/features/location/locationRepository';
import type { PlaceSuggestion } from '../src/features/location/places';

export const popularPlace = (
  name: string,
  lat: number,
  lng: number,
  address: string | null = null,
): PlaceSuggestion => ({
  key: `popular:${name}`,
  name,
  address,
  point: { lat, lng },
  source: 'popular',
});

export const POPULAR = [
  popularPlace('VJTI Campus', 19.022978, 72.856978, 'Matunga, Mumbai'),
  popularPlace('Andheri West', 19.119674, 72.846351),
];

export const searchPlace = (name: string, lat: number, lng: number): PlaceSuggestion => ({
  key: `search:${name}`,
  name,
  address: `${name}, Mumbai`,
  point: { lat, lng },
  source: 'search',
});

/** A location repository whose methods are spies; defaults succeed. */
export function fakeLocationRepository(
  overrides: Partial<LocationRepository> = {},
): jest.Mocked<LocationRepository> {
  return {
    listPopularPlaces: jest.fn(async (): Promise<LocationResult<PlaceSuggestion[]>> => ({
      ok: true,
      data: POPULAR,
    })),
    search: jest.fn(async (): Promise<LocationResult<PlaceSuggestion[]>> => ({
      ok: true,
      data: [],
    })),
    reverse: jest.fn(async (): Promise<LocationResult<PinAddress | null>> => ({
      ok: true,
      data: null,
    })),
    getRideLocations: jest.fn(async () => ({
      ok: true as const,
      data: { start: null, end: null, myPickup: null, myDropoff: null },
    })),
    ...overrides,
  } as jest.Mocked<LocationRepository>;
}
