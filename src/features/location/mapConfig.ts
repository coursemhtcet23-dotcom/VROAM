import type { GeoPoint } from './places';

/** OpenFreeMap's free vector style (no key). */
export const DEFAULT_MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/**
 * The map style. EXPO_PUBLIC_MAP_STYLE_URL can point at another MapLibre style (it is public,
 * not a secret); otherwise OpenFreeMap is used. Static access so Expo inlines the value.
 */
export function mapStyleUrl(value: string | undefined = process.env.EXPO_PUBLIC_MAP_STYLE_URL) {
  const trimmed = value?.trim();
  return trimmed && /^https:\/\//.test(trimmed) ? trimmed : DEFAULT_MAP_STYLE_URL;
}

/** Where the picker opens with nothing chosen: VJTI, the first community's campus. */
export const DEFAULT_MAP_CENTER: GeoPoint = { lat: 19.022978, lng: 72.856978 };
export const DEFAULT_ZOOM = 13;
export const PICKED_ZOOM = 16;

/** Credits required by the map data, the tiles and the address provider. */
export const MAP_CREDITS = 'OpenFreeMap © OpenMapTiles · © OpenStreetMap contributors';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
export const GEOAPIFY_CREDIT = 'Powered by Geoapify';
export const GEOAPIFY_URL = 'https://www.geoapify.com/';
