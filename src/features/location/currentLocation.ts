import * as Location from 'expo-location';

import { roundPoint, type GeoPoint } from './places';

export type CurrentLocationResult =
  { ok: true; point: GeoPoint } | { ok: false; reason: 'denied' | 'servicesOff' | 'unavailable' };

/**
 * One foreground position fix, asked only when the user taps "Use my current location".
 * Nothing runs in the background and the position isn't stored until the user confirms a
 * place.
 */
export async function getCurrentLocation(): Promise<CurrentLocationResult> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== Location.PermissionStatus.GRANTED) {
      return { ok: false, reason: 'denied' };
    }
    if (!(await Location.hasServicesEnabledAsync())) return { ok: false, reason: 'servicesOff' };
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      ok: true,
      point: roundPoint({ lat: position.coords.latitude, lng: position.coords.longitude }),
    };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export const currentLocationMessages: Record<
  Exclude<CurrentLocationResult, { ok: true }>['reason'],
  string
> = {
  denied:
    'Location permission is off. Search for the place or move the map instead; you can allow location in your phone’s settings.',
  servicesOff:
    'Location is turned off on this phone. Turn it on, or search or move the map instead.',
  unavailable: 'Your location couldn’t be found. Search for the place or move the map instead.',
};
