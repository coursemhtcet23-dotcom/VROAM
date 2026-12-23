import Ionicons from '@expo/vector-icons/Ionicons';
import { Camera, Map, Marker, type InitialViewState } from '@maplibre/maplibre-react-native';
import { StyleSheet, View } from 'react-native';

import { MAP_CREDITS, mapStyleUrl } from '../features/location/mapConfig';
import type { GeoPoint } from '../features/location/places';
import { colors, radius, spacing } from '../theme';
import { AppText } from './AppText';

export type MapPinKind = 'start' | 'end' | 'pickup' | 'dropoff';

export interface MapPin {
  kind: MapPinKind;
  /** The place's text name, listed under the map for everyone (screen readers included). */
  label: string;
  point: GeoPoint;
}

const pinColor: Record<MapPinKind, string> = {
  start: colors.primary,
  end: colors.destination,
  pickup: colors.success,
  dropoff: colors.attention,
};

const pinTitle: Record<MapPinKind, string> = {
  start: 'Start',
  end: 'End',
  pickup: 'Your pickup',
  dropoff: 'Your drop-off',
};

/** Fits every pin with some margin; one pin (or identical pins) is centred instead. */
export function viewFor(points: readonly GeoPoint[]): InitialViewState {
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const [south, north, west, east] = [
    Math.min(...lats),
    Math.max(...lats),
    Math.min(...lngs),
    Math.max(...lngs),
  ];
  if (north - south < 0.0005 && east - west < 0.0005) {
    return { center: [(west + east) / 2, (south + north) / 2], zoom: 15 };
  }
  return {
    bounds: [west, south, east, north],
    padding: { top: 40, right: 40, bottom: 40, left: 40 },
  };
}

/**
 * A small read-only map of a ride's pins (VROAM-17): no route line, distance or travel time.
 * The map itself is hidden from screen readers; the list under it names every pin.
 */
export function LocationsMap({ pins, testID }: { pins: readonly MapPin[]; testID?: string }) {
  if (pins.length === 0) return null;
  return (
    <View style={styles.container} testID={testID}>
      <View
        style={styles.mapBox}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Map
          style={styles.map}
          mapStyle={mapStyleUrl()}
          attribution={false}
          logo={false}
          compass={false}
          dragPan={false}
          touchZoom={false}
          doubleTapZoom={false}
          doubleTapHoldZoom={false}
          touchRotate={false}
          touchPitch={false}
        >
          <Camera initialViewState={viewFor(pins.map((p) => p.point))} />
          {pins.map((pin) => (
            <Marker
              key={pin.kind}
              id={pin.kind}
              lngLat={[pin.point.lng, pin.point.lat]}
              anchor="bottom"
            >
              <Ionicons name="location" size={30} color={pinColor[pin.kind]} />
            </Marker>
          ))}
        </Map>
      </View>
      <View style={styles.legend}>
        {pins.map((pin) => (
          <View key={pin.kind} style={styles.legendRow}>
            <View style={[styles.dot, { backgroundColor: pinColor[pin.kind] }]} />
            <AppText variant="caption" color="secondary" style={styles.grow}>
              {pinTitle[pin.kind]}: {pin.label}
            </AppText>
          </View>
        ))}
        <AppText variant="micro" color="secondary">
          {MAP_CREDITS}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.md, alignSelf: 'stretch' },
  mapBox: {
    height: 180,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
  },
  map: { flex: 1 },
  legend: { gap: spacing.xs },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  dot: { width: 10, height: 10, borderRadius: 5 },
  grow: { flex: 1 },
});
