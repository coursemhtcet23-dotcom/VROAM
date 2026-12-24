/** A map position in degrees (WGS 84). */
export interface GeoPoint {
  lat: number;
  lng: number;
}

/** A place the user confirmed: the name they kept and the pin's position. */
export interface PickedLocation {
  name: string;
  point: GeoPoint;
}

/** A row in the picker's results: one of VROAM's popular places, or a search match. */
export interface PlaceSuggestion {
  key: string;
  name: string;
  address: string | null;
  point: GeoPoint;
  source: 'popular' | 'search';
}

export const PLACE_NAME_MAX = 120;
/** Searches start at this many characters (fewer calls to the address provider). */
export const SEARCH_MIN_CHARS = 3;

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function isValidPoint(point: unknown): point is GeoPoint {
  if (typeof point !== 'object' || point === null) return false;
  const { lat, lng } = point as Record<string, unknown>;
  return (
    isFiniteNumber(lat) &&
    isFiniteNumber(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/** Rounds to 6 decimal places (about 0.1 m), the precision the database stores. */
export function roundPoint(point: GeoPoint): GeoPoint {
  return { lat: Math.round(point.lat * 1e6) / 1e6, lng: Math.round(point.lng * 1e6) / 1e6 };
}

/** Reads a coordinate pair from a database row; null unless both are present and valid. */
export function pointFrom(lat: unknown, lng: unknown): GeoPoint | null {
  const toNumber = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v);
  const point = { lat: toNumber(lat), lng: toNumber(lng) };
  return isValidPoint(point) ? point : null;
}

const normalized = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** Popular places whose name or address contains the query; all of them for an empty query. */
export function matchPopular(places: readonly PlaceSuggestion[], query: string): PlaceSuggestion[] {
  const q = normalized(query);
  if (!q) return [...places];
  return places.filter(
    (p) =>
      normalized(p.name).includes(q) || (p.address ? normalized(p.address).includes(q) : false),
  );
}

/** True when the query names a popular place exactly, so the provider isn't asked. */
export function isExactPopularMatch(places: readonly PlaceSuggestion[], query: string): boolean {
  const q = normalized(query);
  return q.length > 0 && places.some((p) => normalized(p.name) === q);
}

/** Validates the name the user will save with a pin. */
export function validatePlaceName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a name for this place.';
  if (trimmed.length > PLACE_NAME_MAX) return `Keep this under ${PLACE_NAME_MAX} characters.`;
  return null;
}

/**
 * Pins closer than this (metres, in a straight line) count as "almost the same spot" (VROAM-23):
 * the user is asked to check them, never blocked.
 */
export const SAME_SPOT_METRES = 50;
const EARTH_RADIUS_METRES = 6_371_000;

/**
 * Straight-line distance between two pins in metres (haversine). Only for the "almost the same
 * spot" warning: never a route or travel distance, and never used for fares.
 */
export function straightLineMetres(a: GeoPoint, b: GeoPoint): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** True when both pins are set and almost on the same spot. */
export function isAlmostSameSpot(a: GeoPoint | null, b: GeoPoint | null): boolean {
  return a !== null && b !== null && straightLineMetres(a, b) < SAME_SPOT_METRES;
}

/** "19.022978, 72.856978": shown when a pin has no address. */
export const formatPoint = (point: GeoPoint) => `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;
