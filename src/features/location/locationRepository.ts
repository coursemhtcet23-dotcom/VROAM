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

/**
 * One person on a ride the caller may see (list_ride_rider_locations, VROAM-18), never the
 * creator. Points are null when the database doesn't share them with the caller: pins set
 * without the sharing notice, a finished ride, or a fellow rider's drop-off.
 */
export interface RiderLocation {
  /** The rider's seat id (accepted) or the request id (pending). */
  entryId: string;
  name: string;
  status: 'accepted' | 'pending';
  isMe: boolean;
  pickup: string;
  dropoff: string;
  pickupPoint: GeoPoint | null;
  dropoffPoint: GeoPoint | null;
}

/** A place name, with its exact point only when the creator may copy it or send it to a cab app. */
export interface CabPlace {
  name: string;
  point: GeoPoint | null;
}

/** One accepted rider in the "Book a cab" sheet (never a pending requester). */
export interface CabRider {
  /** The rider's seat id. */
  entryId: string;
  name: string;
  pickup: CabPlace;
  dropoff: CabPlace;
}

/**
 * What the ride's creator may use to book a cab (get_ride_cab_locations, VROAM-22): the
 * ride's start and end, and accepted riders with points only for pins set with the notice
 * that says the creator may copy them or open them in a cab app.
 */
export interface CabLocations {
  start: CabPlace;
  end: CabPlace;
  riders: CabRider[];
}

export interface LocationRepository {
  /** VROAM's own popular places the caller may see (no address provider call). */
  listPopularPlaces(): Promise<LocationResult<PlaceSuggestion[]>>;
  /** Address search through the geo-search Edge Function. */
  search(text: string, near: GeoPoint | null): Promise<LocationResult<PlaceSuggestion[]>>;
  /** The address at a point, or null when none was found. */
  reverse(point: GeoPoint): Promise<LocationResult<PinAddress | null>>;
  getRideLocations(rideId: string): Promise<LocationResult<RideLocations>>;
  listRiderLocations(rideId: string): Promise<LocationResult<RiderLocation[]>>;
  /**
   * Places for booking a cab. Null when the caller isn't the ride's creator or the ride isn't
   * open, locked or in progress (the database returns no rows).
   */
  getCabLocations(rideId: string): Promise<LocationResult<CabLocations | null>>;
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

/** Exported for tests. Null when the row isn't the expected shape. */
export function parseRiderLocation(row: unknown): RiderLocation | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  if (
    typeof r.entry_id !== 'string' ||
    typeof r.display_name !== 'string' ||
    (r.seat_status !== 'accepted' && r.seat_status !== 'pending') ||
    typeof r.is_me !== 'boolean' ||
    typeof r.pickup !== 'string' ||
    typeof r.dropoff !== 'string'
  ) {
    return null;
  }
  return {
    entryId: r.entry_id,
    name: r.display_name,
    status: r.seat_status,
    isMe: r.is_me,
    pickup: r.pickup,
    dropoff: r.dropoff,
    pickupPoint: pointFrom(r.pickup_lat, r.pickup_lng),
    dropoffPoint: pointFrom(r.dropoff_lat, r.dropoff_lng),
  };
}

/**
 * Exported for tests. get_ride_cab_locations rows: the ride first, then riders. Null for no
 * rows (not the creator, or the ride's status), 'invalid' when the rows aren't the expected shape.
 */
export function parseCabLocations(rows: unknown): CabLocations | null | 'invalid' {
  if (!Array.isArray(rows)) return 'invalid';
  if (rows.length === 0) return null;
  const places = rows.map((row: unknown) => {
    if (typeof row !== 'object' || row === null) return null;
    const r = row as Record<string, unknown>;
    if (
      (r.place_kind !== 'ride' && r.place_kind !== 'rider') ||
      typeof r.entry_id !== 'string' ||
      typeof r.pickup !== 'string' ||
      typeof r.dropoff !== 'string' ||
      (r.place_kind === 'rider' && typeof r.display_name !== 'string')
    ) {
      return null;
    }
    return {
      kind: r.place_kind,
      entryId: r.entry_id,
      name: typeof r.display_name === 'string' ? r.display_name : '',
      pickup: { name: r.pickup, point: pointFrom(r.pickup_lat, r.pickup_lng) },
      dropoff: { name: r.dropoff, point: pointFrom(r.dropoff_lat, r.dropoff_lng) },
    };
  });
  const [ride, ...riders] = places;
  if (!ride || ride.kind !== 'ride' || riders.some((r) => r === null || r.kind !== 'rider')) {
    return 'invalid';
  }
  return {
    start: ride.pickup,
    end: ride.dropoff,
    riders: riders.flatMap((r) =>
      r ? [{ entryId: r.entryId, name: r.name, pickup: r.pickup, dropoff: r.dropoff }] : [],
    ),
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

    async listRiderLocations(rideId) {
      const { data, error } = await client.rpc('list_ride_rider_locations', {
        p_ride_id: rideId,
      });
      if (error) return fromPostgrest(error);
      if (!Array.isArray(data)) return fail('unknown');
      const rows = data.map(parseRiderLocation);
      return rows.every((r): r is RiderLocation => r !== null)
        ? { ok: true, data: rows }
        : fail('unknown');
    },

    async getCabLocations(rideId) {
      const { data, error } = await client.rpc('get_ride_cab_locations', { p_ride_id: rideId });
      if (error) return fromPostgrest(error);
      const parsed = parseCabLocations(data);
      return parsed === 'invalid' ? fail('unknown') : { ok: true, data: parsed };
    },
  };
}
