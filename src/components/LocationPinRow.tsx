import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, sizes, spacing } from '../theme';
import { AppText } from './AppText';

export interface LocationPinRowProps {
  /** The field it belongs to, e.g. "From", for spoken labels. */
  label: string;
  pinned: boolean;
  onPick: () => void;
  onRemove: () => void;
  testID?: string;
}

/**
 * Sits under a place text field (VROAM-17): opens the map picker, or shows that the place is
 * pinned with Change and Remove. Typing in the field still works without a pin.
 */
export function LocationPinRow({ label, pinned, onPick, onRemove, testID }: LocationPinRowProps) {
  if (!pinned) {
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`Choose ${label} on the map`}
        onPress={onPick}
        hitSlop={spacing.md}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      >
        <Ionicons name="map-outline" size={sizes.listIcon} color={colors.primary} />
        <AppText variant="subtitleStrong" color="brand">
          Choose on map
        </AppText>
      </Pressable>
    );
  }
  return (
    <View style={styles.row} testID={testID}>
      <Ionicons name="location" size={sizes.listIcon} color={colors.success} />
      <AppText variant="subtitle" color="success" style={styles.grow}>
        Pinned on map
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Change the ${label} pin`}
        onPress={onPick}
        hitSlop={spacing.md}
        style={styles.action}
      >
        <AppText variant="subtitleStrong" color="brand">
          Change
        </AppText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove the ${label} pin`}
        onPress={onRemove}
        hitSlop={spacing.md}
        style={styles.action}
      >
        <AppText variant="subtitleStrong" color="secondary">
          Remove
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: sizes.minTouchTarget,
    marginTop: -spacing.md,
  },
  pressed: { opacity: 0.7 },
  grow: { flex: 1 },
  action: { minHeight: sizes.minTouchTarget, justifyContent: 'center' },
});
