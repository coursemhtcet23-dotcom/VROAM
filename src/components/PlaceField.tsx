import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, sizes, spacing } from '../theme';
import { AppText } from './AppText';

export interface PlaceFieldProps {
  /** The field's label, e.g. "From" or "Your pickup". */
  label: string;
  /** The confirmed place's name, or null until a place is confirmed on the map. */
  name: string | null;
  /** Shown in the empty field, e.g. "Choose where the ride starts". */
  placeholder: string;
  onPress: () => void;
  /** A hint under the field that is not the value (e.g. the ride's own route). */
  hint?: string;
  error?: string;
  testID?: string;
}

/**
 * A place that must be confirmed on the map (VROAM-23): tapping opens the location picker.
 * Empty, it says to choose the place on the map; confirmed, it shows the name, "Exact location
 * set" and Change. There is no typing here: the picker's search is only for finding a place.
 */
export function PlaceField({
  label,
  name,
  placeholder,
  onPress,
  hint,
  error,
  testID,
}: PlaceFieldProps) {
  const set = name !== null;
  return (
    <View style={styles.container}>
      <AppText variant="subtitle" color="secondary">
        {label}
      </AppText>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={set ? `${label}: ${name}, exact location set` : `${label}: not chosen`}
        accessibilityHint={
          error
            ? `Error: ${error}. Opens the map to choose the place.`
            : set
              ? 'Opens the map to change the place'
              : 'Opens the map to choose the place'
        }
        onPress={onPress}
        style={({ pressed }) => [
          styles.field,
          error ? styles.invalid : null,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons
          name={set ? 'location' : 'map-outline'}
          size={sizes.listIcon}
          color={set ? colors.success : colors.textSecondary}
        />
        <View style={styles.text}>
          <AppText
            variant="input"
            color={set ? 'primary' : 'secondary'}
            maxFontSizeMultiplier={sizes.maxControlFontScale}
          >
            {set ? name : placeholder}
          </AppText>
          {set ? (
            <AppText variant="micro" color="success" testID={testID ? `${testID}-set` : undefined}>
              Exact location set
            </AppText>
          ) : null}
        </View>
        <AppText
          variant="subtitleStrong"
          color="brand"
          maxFontSizeMultiplier={sizes.maxControlFontScale}
        >
          {set ? 'Change' : 'Choose on map'}
        </AppText>
      </Pressable>
      {hint ? (
        <AppText variant="micro" color="secondary">
          {hint}
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="micro" color="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm, alignSelf: 'stretch' },
  field: {
    minHeight: sizes.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  text: { flex: 1, gap: spacing.xxs },
  invalid: { borderColor: colors.danger },
  pressed: { backgroundColor: colors.surfaceMuted },
});
