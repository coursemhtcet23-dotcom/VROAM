// geo-search logic (VROAM-17), kept free of Deno APIs so Jest can test it. The HTTP handling
// is in handler.ts. It validates a signed-in user's request, reserves it against VROAM's limits
// (public.reserve_geo_request), then asks the address provider. Search text and
// coordinates are never logged or stored.

/** A place as the app receives it. Coordinates are rounded to 6 decimal places (~0.1 m). */
export type GeoPlace = { name: string; address: string | null; lat: number; lng: number };
export type Point = { lat: number; lng: number };

/** The address provider. Only Geoapify is implemented; the interface keeps it replaceable. */
export interface GeoProvider {
  autocomplete(text: string, near: Point | null): Promise<GeoPlace[]>;
  reverse(point: Point): Promise<GeoPlace | null>;
}

export type GeoRequest =
  { kind: 'search'; text: string; near: Point | null } | { kind: 'reverse'; point: Point };

/** What public.reserve_geo_request returns. */
export type ReserveOutcome = 'ok' | 'user_minute' | 'user_day' | 'global_rate' | 'global_day';

export type GeoErrorCode =
  'invalid_request' | 'user_limit' | 'daily_limit' | 'busy' | 'provider_error';

export type GeoResponseBody =
  { places: GeoPlace[] } | { place: GeoPlace | null } | { error: GeoErrorCode };

export type GeoResponse = { status: number; body: GeoResponseBody };

export const SEARCH_MIN_LENGTH = 3;
export const SEARCH_MAX_LENGTH = 100;
export const SEARCH_RESULT_LIMIT = 5;
export const NAME_MAX = 120;
export const ADDRESS_MAX = 200;
/** One retry after this delay when the overall per-second limit is reached. */
export const GLOBAL_RATE_RETRY_MS = 300;
export const PROVIDER_TIMEOUT_MS = 8000;

export class ProviderError extends Error {
  constructor(readonly status: number | null) {
    super(`provider request failed (${status ?? 'network'})`);
    this.name = 'ProviderError';
  }
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function parsePoint(value: unknown): Point | null {
  if (typeof value !== 'object' || value === null) return null;
  const { lat, lng } = value as Record<string, unknown>;
  if (!isNumber(lat) || !isNumber(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

/** The request body, or null when it isn't a valid request. */
export function parseGeoRequest(body: unknown): GeoRequest | null {
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  if (record.kind === 'search') {
    if (typeof record.text !== 'string') return null;
    const text = record.text.trim().replace(/\s+/g, ' ');
    if (text.length < SEARCH_MIN_LENGTH || text.length > SEARCH_MAX_LENGTH) return null;
    if (record.near !== undefined && record.near !== null && !parsePoint(record.near)) return null;
    return { kind: 'search', text, near: parsePoint(record.near) };
  }
  if (record.kind === 'reverse') {
    const point = parsePoint(record.point);
    return point ? { kind: 'reverse', point } : null;
  }
  return null;
}

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;

/** One provider result as a GeoPlace, or null when it lacks a usable name or position. */
export function toPlace(raw: {
  name?: unknown;
  address?: unknown;
  lat?: unknown;
  lng?: unknown;
}): GeoPlace | null {
  if (!isNumber(raw.lat) || !isNumber(raw.lng)) return null;
  const point = parsePoint({ lat: raw.lat, lng: raw.lng });
  if (!point) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;
  const address = typeof raw.address === 'string' ? raw.address.trim() : '';
  return {
    name: clip(name, NAME_MAX),
    address: address && address !== name ? clip(address, ADDRESS_MAX) : null,
    lat: round6(point.lat),
    lng: round6(point.lng),
  };
}

export type ReserveFn = () => Promise<ReserveOutcome>;

export type HandleOptions = {
  body: unknown;
  reserve: ReserveFn;
  provider: GeoProvider;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Validates, reserves one request against the limits, and asks the provider. */
export async function handleGeoRequest({
  body,
  reserve,
  provider,
  sleep = defaultSleep,
}: HandleOptions): Promise<GeoResponse> {
  const request = parseGeoRequest(body);
  if (!request) return { status: 400, body: { error: 'invalid_request' } };

  let outcome = await reserve();
  if (outcome === 'global_rate') {
    await sleep(GLOBAL_RATE_RETRY_MS);
    outcome = await reserve();
  }
  switch (outcome) {
    case 'ok':
      break;
    case 'user_minute':
    case 'user_day':
      return { status: 429, body: { error: 'user_limit' } };
    case 'global_day':
      return { status: 429, body: { error: 'daily_limit' } };
    case 'global_rate':
      return { status: 503, body: { error: 'busy' } };
    default:
      throw new Error('unexpected reservation result');
  }

  try {
    if (request.kind === 'search') {
      const places = await provider.autocomplete(request.text, request.near);
      return { status: 200, body: { places: places.slice(0, SEARCH_RESULT_LIMIT) } };
    }
    return { status: 200, body: { place: await provider.reverse(request.point) } };
  } catch (e) {
    if (e instanceof ProviderError && e.status === 429) {
      return { status: 503, body: { error: 'busy' } };
    }
    return { status: 502, body: { error: 'provider_error' } };
  }
}

// --- Geoapify ---------------------------------------------------------------------------

export const GEOAPIFY_AUTOCOMPLETE_URL = 'https://api.geoapify.com/v1/geocode/autocomplete';
export const GEOAPIFY_REVERSE_URL = 'https://api.geoapify.com/v1/geocode/reverse';

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

type GeoapifyResult = {
  name?: unknown;
  formatted?: unknown;
  address_line1?: unknown;
  address_line2?: unknown;
  lat?: unknown;
  lon?: unknown;
};

function geoapifyPlace(result: GeoapifyResult): GeoPlace | null {
  const name =
    (typeof result.name === 'string' && result.name.trim()) ||
    (typeof result.address_line1 === 'string' && result.address_line1.trim()) ||
    (typeof result.formatted === 'string' && result.formatted.trim()) ||
    '';
  return toPlace({
    name,
    address: typeof result.formatted === 'string' ? result.formatted : result.address_line2,
    lat: result.lat,
    lng: result.lon,
  });
}

function resultsOf(json: unknown): GeoapifyResult[] {
  if (typeof json !== 'object' || json === null) throw new ProviderError(200);
  const results = (json as { results?: unknown }).results;
  if (!Array.isArray(results)) throw new ProviderError(200);
  return results.filter((r): r is GeoapifyResult => typeof r === 'object' && r !== null);
}

/**
 * Geoapify Geocoding API (free plan: 3,000 credits a day, 5 requests a second; autocomplete
 * and reverse geocoding cost 1 credit each). Results are limited to India.
 */
export function geoapifyProvider(
  apiKey: string,
  fetchFn: FetchLike,
  timeoutMs = PROVIDER_TIMEOUT_MS,
): GeoProvider {
  async function get(base: string, params: Record<string, string>): Promise<GeoapifyResult[]> {
    const url = `${base}?${new URLSearchParams({ ...params, format: 'json', lang: 'en', apiKey })}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await fetchFn(url, { signal: controller.signal });
      } catch {
        throw new ProviderError(null);
      }
      if (!response.ok) throw new ProviderError(response.status);
      let json: unknown;
      try {
        json = await response.json();
      } catch {
        throw new ProviderError(response.status);
      }
      return resultsOf(json);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async autocomplete(text, near) {
      const params: Record<string, string> = {
        text,
        filter: 'countrycode:in',
        limit: String(SEARCH_RESULT_LIMIT),
      };
      if (near) params.bias = `proximity:${near.lng},${near.lat}`;
      const results = await get(GEOAPIFY_AUTOCOMPLETE_URL, params);
      return results.map(geoapifyPlace).filter((p): p is GeoPlace => p !== null);
    },
    async reverse(point) {
      const results = await get(GEOAPIFY_REVERSE_URL, {
        lat: String(point.lat),
        lon: String(point.lng),
        limit: '1',
      });
      return results.map(geoapifyPlace).find((p): p is GeoPlace => p !== null) ?? null;
    },
  };
}
