import { StyleSheet, View } from 'react-native';

import type { RiderPinRow } from '../features/location/riderPins';
import { riderRowDescription } from '../features/location/riderPins';
import { colors, radius, spacing } from '../theme';
import { AppText } from './AppText';
import { PinGlyph } from './LocationsMap';
import { StatusPill } from './StatusPill';

/**
 * The people under the ride map (VROAM-18): number (as on the map), name, pickup and
 * drop-off place names, and whether each is on the map or a place name only. Each row reads
 * as one sentence to screen readers, so they get everything the map shows.
 */
export function RiderPinList({
  rows,
  showStatus,
  testID,
}: {
  rows: readonly RiderPinRow[];
  /** The creator sees pending requests and accepted riders together. */
  showStatus: boolean;
  testID?: string;
}) {
  return (
    <View style={styles.list} testID={testID}>
      {rows.map((row) => (
        <View
          key={row.key}
          style={styles.row}
          accessible
          accessibilityLabel={riderRowDescription(row, showStatus)}
          testID={`rider-pin-row-${row.key}`}
        >
          <View style={styles.number}>
            <AppText variant="label" color="brand" maxFontSizeMultiplier={1.4}>
              {row.badge}
            </AppText>
          </View>
          <View style={styles.text}>
            <View style={styles.nameLine}>
              <AppText variant="label" style={styles.grow} numberOfLines={2}>
                {row.isMe ? `${row.name} (you)` : row.name}
              </AppText>
              {showStatus && row.status === 'pending' ? (
                <StatusPill label="Requested" tone="brand" />
              ) : null}
            </View>
            <PlaceLine kind="pickup" badge={row.badge} label={row.pickup} onMap={row.pickupOnMap} />
            <PlaceLine
              kind="dropoff"
              badge={row.badge}
              label={row.dropoff}
              onMap={row.dropoffOnMap}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

function PlaceLine({
  kind,
  badge,
  label,
  onMap,
}: {
  kind: 'pickup' | 'dropoff';
  badge: string;
  label: string;
  onMap: boolean;
}) {
  return (
    <View style={styles.placeLine}>
      {onMap ? <PinGlyph kind={kind} badge={badge} size="legend" /> : <View style={styles.noPin} />}
      <AppText variant="caption" color="secondary" style={styles.grow}>
        {`${kind === 'pickup' ? 'Pickup' : 'Drop-off'}: ${label}${onMap ? '' : ' · place name only'}`}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  number: {
    minWidth: 32,
    height: 32,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  text: { flex: 1, gap: spacing.xs },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  placeLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  noPin: { width: 18 },
  grow: { flex: 1 },
});
