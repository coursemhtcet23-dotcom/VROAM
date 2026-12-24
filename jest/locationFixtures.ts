import type {
  CabLocations,
  LocationRepository,
  LocationResult,
  PinAddress,
  RiderLocation,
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

/** A rider row as list_ride_rider_locations returns it (VROAM-18). */
export const riderLocation = (overrides: Partial<RiderLocation> = {}): RiderLocation => ({
  entryId: 'seat-1',
  name: 'Alice Iyer',
  status: 'accepted',
  isMe: false,
  pickup: 'Kandivali',
  dropoff: 'Dadar',
  pickupPoint: { lat: 19.2041, lng: 72.8514 },
  dropoffPoint: null,
  ...overrides,
});

/**
 * get_ride_cab_locations for the creator (VROAM-22), with made-up points: the ride, Alice with
 * both pins set with the new notice, and Amy whose pins were set before it (names only).
 */
export const cabLocations = (overrides: Partial<CabLocations> = {}): CabLocations => ({
  start: { name: 'Borivali East', point: { lat: 19.2289, lng: 72.857208 } },
  end: { name: 'VJTI Campus', point: { lat: 19.022978, lng: 72.856978 } },
  riders: [
    {
      entryId: 'seat-alice',
      name: 'Alice Iyer',
      pickup: { name: 'Kandivali', point: { lat: 19.2041, lng: 72.8514 } },
      dropoff: { name: 'Dadar', point: { lat: 19.0176, lng: 72.8562 } },
    },
    {
      entryId: 'seat-amy',
      name: 'Amy Das',
      pickup: { name: 'Malad', point: null },
      dropoff: { name: 'Matunga', point: null },
    },
  ],
  ...overrides,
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
    listRiderLocations: jest.fn(async (): Promise<LocationResult<RiderLocation[]>> => ({
      ok: true,
      data: [],
    })),
    getCabLocations: jest.fn(async (): Promise<LocationResult<CabLocations | null>> => ({
      ok: true,
      data: null,
    })),
    ...overrides,
  } as jest.Mocked<LocationRepository>;
}
