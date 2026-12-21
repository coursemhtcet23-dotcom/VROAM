import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, sizes, spacing } from '../theme';
import { AppText } from './AppText';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export interface ListRowProps {
  label: string;
  icon?: IconName;
  onPress: () => void;
  accessibilityHint?: string;
}

/** Navigation row with leading icon and trailing chevron (Profile 2:82). */
export function ListRow({ label, icon, onPress, accessibilityHint }: ListRowProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {icon ? <Ionicons name={icon} size={sizes.listIcon} color={colors.textPrimary} /> : null}
      <View style={styles.label}>
        <AppText variant="label">{label}</AppText>
      </View>
      <Ionicons name="chevron-forward" size={15} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
    paddingVertical: spacing.xl,
    paddingHorizontal: 2,
  },
  label: { flex: 1 },
  pressed: { backgroundColor: colors.surfaceMuted },
});
