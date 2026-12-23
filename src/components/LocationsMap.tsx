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
  /** Unique per pin; defaults to the kind (one pin of each kind). */
  key?: string;
  /** Short text on the marker, e.g. a rider's number ("1") or "You". */
  badge?: string;
  /** The legend title; defaults to Start, End, Your pickup or Your drop-off. */
  title?: string;
}

const pinColor: Record<MapPinKind, string> = {
  start: colors.primary,
  end: colors.destination,
  pickup: colors.success,
  dropoff: colors.attention,
};

/** Each kind has its own icon and shape, so pins never rely on color alone. */
const pinIcon: Record<MapPinKind, keyof typeof Ionicons.glyphMap> = {
  start: 'radio-button-on',
  end: 'location',
  pickup: 'person',
  dropoff: 'flag',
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

export interface PinGroup {
  key: string;
  kind: MapPinKind;
  point: GeoPoint;
  /** Badges of every pin at this point, e.g. "1, 2" for two riders with the same pickup. */
  badge: string | undefined;
}

/** One marker per kind and point: pins of the same kind at the same spot share a marker. */
export function groupPins(pins: readonly MapPin[]): PinGroup[] {
  const groups: PinGroup[] = [];
  const byKey: Record<string, { group: PinGroup; badges: string[] }> = {};
  for (const pin of pins) {
    const key = `${pin.kind}:${pin.point.lat.toFixed(6)},${pin.point.lng.toFixed(6)}`;
    const existing = byKey[key];
    if (existing) {
      if (pin.badge) existing.badges.push(pin.badge);
      existing.group.badge = existing.badges.length > 0 ? existing.badges.join(', ') : undefined;
      continue;
    }
    const group: PinGroup = { key, kind: pin.kind, point: pin.point, badge: pin.badge };
    byKey[key] = { group, badges: pin.badge ? [pin.badge] : [] };
    groups.push(group);
  }
  return groups;
}

/** A pin's marker: colored badge with the kind's icon and shape, plus optional text. */
export function PinGlyph({
  kind,
  badge,
  size = 'map',
}: {
  kind: MapPinKind;
  badge?: string;
  size?: 'map' | 'legend';
}) {
  const small = size === 'legend';
  return (
    <View
      style={[
        styles.glyph,
        small ? styles.glyphSmall : styles.glyphMap,
        kind === 'dropoff' ? styles.square : kind === 'pickup' ? styles.round : styles.tag,
        { backgroundColor: pinColor[kind] },
      ]}
    >
      <Ionicons name={pinIcon[kind]} size={small ? 10 : 13} color={colors.textOnPrimary} />
      {badge ? (
        <AppText
          variant="micro"
          style={styles.glyphText}
          maxFontSizeMultiplier={1.2}
          numberOfLines={1}
        >
          {badge}
        </AppText>
      ) : null}
    </View>
  );
}

/**
 * A small read-only map of a ride's pins (VROAM-17/18): no route line, distance or travel
 * time. The map itself is hidden from screen readers; the list under it (here, or the
 * screen's own list when `legend` is false) names every pin.
 */
export function LocationsMap({
  pins,
  testID,
  legend = true,
}: {
  pins: readonly MapPin[];
  testID?: string;
  /** List pins under the map: all (default), none, or those the filter keeps. */
  legend?: boolean | ((pin: MapPin) => boolean);
}) {
  if (pins.length === 0) return null;
  const groups = groupPins(pins);
  const legendPins =
    legend === true ? pins : legend === false ? [] : pins.filter((pin) => legend(pin));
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
          {groups.map((group) => (
            <Marker
              key={group.key}
              id={group.key}
              lngLat={[group.point.lng, group.point.lat]}
              anchor="center"
            >
              <PinGlyph kind={group.kind} badge={group.badge} />
            </Marker>
          ))}
        </Map>
      </View>
      <View style={styles.legend}>
        {legendPins.map((pin) => (
          <View key={pin.key ?? pin.kind} style={styles.legendRow}>
            <PinGlyph kind={pin.kind} badge={pin.badge} size="legend" />
            <AppText variant="caption" color="secondary" style={styles.grow}>
              {pin.title ?? pinTitle[pin.kind]}: {pin.label}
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
  grow: { flex: 1 },
  glyph: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  glyphMap: { minWidth: 26, height: 26, paddingHorizontal: spacing.xs },
  glyphSmall: { minWidth: 18, height: 18, paddingHorizontal: 2 },
  round: { borderRadius: 13 },
  square: { borderRadius: 3 },
  tag: { borderRadius: 7 },
  glyphText: { color: colors.textOnPrimary, fontWeight: '700' },
});
