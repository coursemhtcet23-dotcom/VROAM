import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, fontFamily, radius, sizes, spacing } from '../theme';
import { AppText } from './AppText';

export interface ChoiceChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  /** Extra context for screen readers, e.g. why an option is unavailable. */
  accessibilityHint?: string;
  leading?: ReactNode;
}

/**
 * Single-choice chip from Ride details (2:38): seats, ride type, split method. 31 pt in
 * Figma; drawn at 36 pt with extra hit area so the touch target reaches 44 pt.
 */
export function ChoiceChip({
  label,
  selected,
  onPress,
  disabled = false,
  accessibilityHint,
  leading,
}: ChoiceChipProps) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected, checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [
        styles.chip,
        selected ? styles.selected : styles.unselected,
        disabled && styles.disabled,
        pressed && !selected && styles.pressed,
      ]}
    >
      {leading ? <View>{leading}</View> : null}
      <AppText
        variant="captionMedium"
        style={selected ? styles.selectedText : styles.text}
        maxFontSizeMultiplier={sizes.maxControlFontScale}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

export function ChoiceChipGroup({ children, label }: { children: ReactNode; label: string }) {
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  unselected: { backgroundColor: colors.surface, borderColor: colors.border },
  selected: { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
  disabled: { opacity: 0.5 },
  pressed: { backgroundColor: colors.surfaceMuted },
  text: { color: colors.textSecondary },
  selectedText: { color: colors.primary, fontFamily: fontFamily.semiBold },
  group: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
