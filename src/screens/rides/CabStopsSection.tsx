import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, InfoPanel } from '../../components';
import { openCabApp, type CabProvider, type PinnedCabPlace } from '../../features/cab/cabProvider';
import {
  cabStopRole,
  defaultCabStops,
  MAX_CAB_PLACES,
  moveCabStop,
  type CabStop,
} from '../../features/cab/cabStops';
import type { CabLocations } from '../../features/location/locationRepository';
import { isAlmostSameSpot } from '../../features/location/places';
import { colors, radius, sizes, spacing } from '../../theme';

export interface CabStopsSectionProps {
  locations: CabLocations;
  provider: CabProvider;
  /** The cab app opened; whether anything gets booked there is never known. */
  onOpened?: () => void;
}

/**
 * "Open in Uber" (decision log #27, the only Uber button since VROAM-25): one pickup, then
 * stops in the creator's order, the last being the final drop-off. With no stops in between,
 * Uber gets just the pickup and drop-off. The list starts in joining order and the creator
 * moves or removes places; VROAM never suggests a route. Only places with an exact pin the
 * creator may share go into the link; the rest are listed to add by hand. The order lives in
 * this component only and starts again each time the sheet opens.
 */
export function CabStopsSection({ locations, provider, onOpened }: CabStopsSectionProps) {
  const [{ stops: initial, unpinned }] = useState(() => defaultCabStops(locations));
  const [stops, setStops] = useState<CabStop[]>(initial);
  const [removed, setRemoved] = useState<CabStop[]>([]);
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);

  const announce = (message: string) => AccessibilityInfo.announceForAccessibility(message);

  const move = (index: number, to: number) => {
    const next = moveCabStop(stops, index, to);
    setStops(next);
    const item = stops[index];
    if (item) announce(`${item.who} is now ${cabStopRole(to, next.length).toLowerCase()}`);
  };

  const remove = (index: number) => {
    const item = stops[index];
    if (!item) return;
    setStops(stops.filter((_, i) => i !== index));
    setRemoved([...removed, item]);
    announce(`${item.who} removed from the link`);
  };

  /** Put back just before the final drop-off, so adding a place back never changes it. */
  const addBack = (item: CabStop) => {
    const at = Math.max(stops.length - 1, 0);
    const next =
      stops.length < 2 ? [...stops, item] : [...stops.slice(0, at), item, ...stops.slice(at)];
    setStops(next);
    setRemoved(removed.filter((r) => r.key !== item.key));
    announce(
      `${item.who} added back as ${cabStopRole(next.indexOf(item), next.length).toLowerCase()}`,
    );
  };

  const [pickup, ...rest] = stops;
  const tooFew = stops.length < 2;
  const tooMany = stops.length > MAX_CAB_PLACES;

  const open = async (from: PinnedCabPlace, to: PinnedCabPlace[]) => {
    setOpening(true);
    setOpenFailed(false);
    const result = await openCabApp(provider, from, to);
    setOpening(false);
    if (result === 'unavailable') {
      setOpenFailed(true);
      announce(`Couldn’t open ${provider.name}`);
      return;
    }
    onOpened?.();
  };

  return (
    <View style={styles.section} testID="book-cab-stops">
      <AppText variant="section" accessibilityRole="header">
        Open in {provider.name}
      </AppText>
      <AppText variant="subtitle" color="secondary">
        The first place is the pickup and the last is the final drop-off. The list starts with the
        ride’s start, then riders’ pickups and drop-offs in the order they joined, then the ride’s
        end. Put them in the order you want. Opening {provider.name} shares these places with{' '}
        {provider.name}.
      </AppText>

      {stops.length === 0 ? (
        <AppText variant="caption" color="secondary" testID="book-cab-stops-empty">
          No places with an exact pin to send.
        </AppText>
      ) : (
        <View style={styles.list}>
          {stops.map((stop, index) => (
            <StopRow
              key={stop.key}
              stop={stop}
              role={cabStopRole(index, stops.length)}
              sameAsBefore={
                index > 0 &&
                isAlmostSameSpot(stops[index - 1]?.place.point ?? null, stop.place.point)
              }
              canMoveUp={index > 0}
              canMoveDown={index < stops.length - 1}
              onMoveUp={() => move(index, index - 1)}
              onMoveDown={() => move(index, index + 1)}
              onRemove={() => remove(index)}
            />
          ))}
        </View>
      )}

      {removed.length > 0 ? (
        <View style={styles.removed} testID="book-cab-stops-removed">
          <AppText variant="captionMedium" color="secondary">
            Removed from the link
          </AppText>
          {removed.map((item) => (
            <View key={item.key} style={styles.removedRow}>
              <AppText variant="caption" style={styles.removedName}>
                {item.who}: {item.place.name}
              </AppText>
              <Button
                label="Add back"
                variant="secondary"
                accessibilityHint={`Adds ${item.who} back to the link as a stop`}
                onPress={() => addBack(item)}
                testID={`book-cab-add-back-${item.key}`}
              />
            </View>
          ))}
        </View>
      ) : null}

      {unpinned.length > 0 ? (
        <AppText variant="caption" color="secondary" testID="book-cab-stops-unpinned">
          No exact pin, so not in the link: {unpinned.map((p) => `${p.who} (${p.name})`).join(', ')}
          . Add {unpinned.length > 1 ? 'them' : 'it'} in {provider.name} with Add stop, using the
          copy buttons below.
        </AppText>
      ) : null}

      <InfoPanel
        title={`Check every stop in ${provider.name}`}
        message={`${provider.name} may limit the number of stops or charge for waiting at them. If ${provider.name} doesn’t show all the stops, add them in ${provider.name} by hand using the copy buttons below.`}
        testID="book-cab-stops-check"
      />

      {tooFew ? (
        <AppText variant="caption" color="secondary" testID="book-cab-stops-too-few">
          Keep at least two places to open {provider.name}.
        </AppText>
      ) : null}
      {tooMany ? (
        <AppText variant="caption" color="danger" testID="book-cab-stops-too-many">
          {provider.name} takes a pickup and up to {MAX_CAB_PLACES - 1} stops. Remove{' '}
          {stops.length - MAX_CAB_PLACES} {stops.length - MAX_CAB_PLACES > 1 ? 'places' : 'place'}.
        </AppText>
      ) : null}

      <Button
        label={`Open in ${provider.name}`}
        loading={opening}
        disabled={!pickup || tooFew || tooMany}
        onPress={() => {
          if (pickup && !tooFew && !tooMany)
            void open(
              pickup.place,
              rest.map((s) => s.place),
            );
        }}
        accessibilityHint={`Opens ${provider.name} with the pickup and stops in this order`}
        testID="book-cab-stops-button"
      />
      {openFailed ? (
        <InfoPanel
          tone="danger"
          title={`Couldn’t open ${provider.name}`}
          message={`${provider.name} may not be installed on this phone. You can copy the places below and paste them into a cab app.`}
          live
          testID="book-cab-stops-failed"
        />
      ) : null}
    </View>
  );
}

interface StopRowProps {
  stop: CabStop;
  role: string;
  sameAsBefore: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}

function StopRow({
  stop,
  role,
  sameAsBefore,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onRemove,
}: StopRowProps) {
  return (
    <View style={styles.row} testID={`book-cab-stop-${stop.key}`}>
      <View
        style={styles.rowText}
        accessible
        accessibilityLabel={`${role}: ${stop.place.name}, ${stop.who}`}
      >
        <AppText variant="captionMedium" color="secondary">
          {role}
        </AppText>
        <AppText variant="subtitleStrong">{stop.place.name}</AppText>
        <AppText variant="caption" color="secondary">
          {stop.who}
        </AppText>
        {sameAsBefore ? (
          <AppText variant="caption" color="secondary">
            Almost the same spot as the place before. You can remove it.
          </AppText>
        ) : null}
      </View>
      <IconAction
        icon="chevron-up"
        label={`Move ${stop.who} up`}
        disabled={!canMoveUp}
        onPress={onMoveUp}
      />
      <IconAction
        icon="chevron-down"
        label={`Move ${stop.who} down`}
        disabled={!canMoveDown}
        onPress={onMoveDown}
      />
      <IconAction icon="close" label={`Remove ${stop.who} from the link`} onPress={onRemove} />
    </View>
  );
}

function IconAction({
  icon,
  label,
  disabled = false,
  onPress,
}: {
  icon: 'chevron-up' | 'chevron-down' | 'close';
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.icon, pressed && !disabled ? styles.iconPressed : null]}
    >
      <Ionicons
        name={icon}
        size={sizes.listIcon}
        color={disabled ? colors.border : colors.textPrimary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.lg },
  list: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.xl,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
  },
  rowText: { flex: 1, gap: spacing.xs },
  icon: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
  },
  iconPressed: { backgroundColor: colors.border },
  removed: { gap: spacing.sm },
  removedRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md },
  removedName: { flex: 1, minWidth: 140 },
});
