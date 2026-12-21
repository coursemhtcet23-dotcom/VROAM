import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radius, sizes, spacing } from '../theme';
import type { IconName } from './ListRow';
import { AppText } from './AppText';

export interface PickerFieldProps {
  label: string;
  /** Formatted value, or null to show the placeholder. */
  value: string | null;
  placeholder: string;
  icon: IconName;
  onPress: () => void;
  error?: string;
  testID?: string;
}

/** Input-styled button that opens a picker (Departure Time in Ride details, 2:38). */
export function PickerField({
  label,
  value,
  placeholder,
  icon,
  onPress,
  error,
  testID,
}: PickerFieldProps) {
  return (
    <View style={styles.container}>
      <AppText variant="subtitle" color="secondary">
        {label}
      </AppText>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ?? placeholder}`}
        accessibilityHint={error ? `Error: ${error}` : 'Opens a picker'}
        onPress={onPress}
        style={({ pressed }) => [
          styles.field,
          error ? styles.invalid : null,
          pressed && styles.pressed,
        ]}
      >
        <AppText
          variant="input"
          color={value ? 'primary' : 'secondary'}
          style={styles.value}
          maxFontSizeMultiplier={sizes.maxControlFontScale}
        >
          {value ?? placeholder}
        </AppText>
        <Ionicons name={icon} size={sizes.listIcon} color={colors.textSecondary} />
      </Pressable>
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
  value: { flex: 1 },
  invalid: { borderColor: colors.danger },
  pressed: { backgroundColor: colors.surfaceMuted },
});
