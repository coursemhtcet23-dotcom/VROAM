import {
  FunctionsFetchError,
  FunctionsHttpError,
  type PostgrestError,
  type SupabaseClient,
} from '@supabase/supabase-js';

import { toRepositoryError } from '../onboarding/onboardingRepository';
import { pointFrom, type GeoPoint, type PlaceSuggestion } from './places';

export type LocationErrorKind =
  'offline' | 'userLimit' | 'dailyLimit' | 'busy' | 'provider' | 'sessionExpired' | 'unknown';

export interface LocationError {
  kind: LocationErrorKind;
  message: string;
}

export type LocationResult<T> = { ok: true; data: T } | { ok: false; error: LocationError };

const messages: Record<LocationErrorKind, string> = {
  offline: 'You seem to be offline. You can still move the map to place the pin and type a name.',
  userLimit:
    'You’ve searched a lot in a short time. Wait a little, or move the map to place the pin and type a name.',
  dailyLimit: 'Address search is paused for today. Move the map to place the pin and type a name.',
  busy: 'Address search is busy. Try again in a moment, or place the pin and type a name.',
  provider:
    'Address search isn’t working right now. Move the map to place the pin and type a name.',
  sessionExpired: 'Your session has expired. Please sign in again.',
  unknown: 'Something went wrong. Move the map to place the pin and type a name.',
};

const fail = (kind: LocationErrorKind): { ok: false; error: LocationError } => ({
  ok: false,
  error: { kind, message: messages[kind] },
});

/** The address under the pin, when one was found. */
export interface PinAddress {
  name: string;
  address: string | null;
}

/** Exact coordinates the database lets the caller see for one ride (get_ride_locations). */
export interface RideLocations {
  start: GeoPoint | null;
  end: GeoPoint | null;
  myPickup: GeoPoint | null;
  myDropoff: GeoPoint | null;
}

export interface LocationRepository {
  /** VROAM's own popular places the caller may see (no address provider call). */
  listPopularPlaces(): Promise<LocationResult<PlaceSuggestion[]>>;
  /** Address search through the geo-search Edge Function. */
  search(text: string, near: GeoPoint | null): Promise<LocationResult<PlaceSuggestion[]>>;
  /** The address at a point, or null when none was found. */
  reverse(point: GeoPoint): Promise<LocationResult<PinAddress | null>>;
  getRideLocations(rideId: string): Promise<LocationResult<RideLocations>>;
}

function fromPostgrest(error: Pick<PostgrestError, 'code' | 'message'>) {
  const kind = toRepositoryError(error).kind;
  return fail(
    kind === 'offline' ? 'offline' : kind === 'sessionExpired' ? 'sessionExpired' : 'unknown',
  );
}

/** Maps a functions.invoke error, reading the function's own error code where it sent one. */
export async function toFunctionError(
  error: unknown,
): Promise<{ ok: false; error: LocationError }> {
  if (error instanceof FunctionsFetchError) return fail('offline');
  if (error instanceof FunctionsHttpError) {
    const response: unknown = error.context;
    const status = response instanceof Response ? response.status : null;
    let code: unknown = null;
    if (response instanceof Response) {
      try {
        code = ((await response.json()) as { error?: unknown } | null)?.error;
      } catch {
        code = null;
      }
    }
    if (status === 401) return fail('sessionExpired');
    if (code === 'user_limit') return fail('userLimit');
    if (code === 'daily_limit') return fail('dailyLimit');
    if (code === 'busy' || status === 503 || status === 429) return fail('busy');
    return fail('provider');
  }
  return fail('unknown');
}

function parsePlace(row: unknown, source: PlaceSuggestion['source'], index: number) {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const point = pointFrom(r.lat, r.lng);
  if (!point || typeof r.name !== 'string' || !r.name.trim()) return null;
  const suggestion: PlaceSuggestion = {
    key:
      typeof r.id === 'string' ? `popular:${r.id}` : `${source}:${index}:${point.lat},${point.lng}`,
    name: r.name.trim(),
    address: typeof r.address === 'string' && r.address.trim() ? r.address.trim() : null,
    point,
    source,
  };
  return suggestion;
}

const parsePlaces = (rows: unknown, source: PlaceSuggestion['source']) =>
  Array.isArray(rows)
    ? rows
        .map((row, i) => parsePlace(row, source, i))
        .filter((p): p is PlaceSuggestion => p !== null)
    : null;

/** Exported for tests. */
export function parseRideLocations(row: unknown): RideLocations | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  return {
    start: pointFrom(r.origin_lat, r.origin_lng),
    end: pointFrom(r.destination_lat, r.destination_lng),
    myPickup: pointFrom(r.my_pickup_lat, r.my_pickup_lng),
    myDropoff: pointFrom(r.my_dropoff_lat, r.my_dropoff_lng),
  };
}

export function createLocationRepository(client: SupabaseClient): LocationRepository {
  return {
    async listPopularPlaces() {
      const { data, error } = await client.rpc('list_popular_places');
      if (error) return fromPostgrest(error);
      const places = parsePlaces(data, 'popular');
      return places ? { ok: true, data: places } : fail('unknown');
    },

    async search(text, near) {
      const { data, error } = await client.functions.invoke('geo-search', {
        body: { kind: 'search', text, near },
      });
      if (error) return toFunctionError(error);
      const places = parsePlaces((data as { places?: unknown } | null)?.places, 'search');
      return places ? { ok: true, data: places } : fail('provider');
    },

    async reverse(point) {
      const { data, error } = await client.functions.invoke('geo-search', {
        body: { kind: 'reverse', point },
      });
      if (error) return toFunctionError(error);
      if (typeof data !== 'object' || data === null || !('place' in data)) return fail('provider');
      const place = (data as { place: unknown }).place;
      if (place === null) return { ok: true, data: null };
      const parsed = parsePlace(place, 'search', 0);
      return parsed
        ? { ok: true, data: { name: parsed.name, address: parsed.address } }
        : fail('provider');
    },

    async getRideLocations(rideId) {
      const { data, error } = await client.rpc('get_ride_locations', { p_ride_id: rideId });
      if (error) return fromPostgrest(error);
      const row = Array.isArray(data) && data.length === 1 ? parseRideLocations(data[0]) : null;
      return row ? { ok: true, data: row } : fail('unknown');
    },
  };
}
