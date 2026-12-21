import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentRef, Ref } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { colors, fontFamily, radius, sizes, spacing, typography } from '../theme';

export interface SearchFieldProps extends Omit<
  TextInputProps,
  'style' | 'placeholderTextColor' | 'value' | 'onChangeText'
> {
  value: string;
  onChangeText: (text: string) => void;
  /** Spoken label; the placeholder alone isn't announced reliably. */
  label: string;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}

/** Filled search box from the rides feed (2:30): search icon, input, clear button. */
export function SearchField({ value, onChangeText, label, ref, ...inputProps }: SearchFieldProps) {
  return (
    <View style={styles.box}>
      <Ionicons name="search" size={sizes.listIcon} color={colors.textSecondary} />
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholderTextColor={colors.textSecondary}
        maxFontSizeMultiplier={sizes.maxControlFontScale}
        returnKeyType="search"
        autoCorrect={false}
        style={styles.input}
        {...inputProps}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChangeText('')}
          hitSlop={spacing.lg}
        >
          <Ionicons name="close-circle" size={sizes.listIcon} color={colors.textSecondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.inputFill,
  },
  input: {
    ...typography.subtitle,
    fontFamily: fontFamily.regular,
    flex: 1,
    color: colors.textPrimary,
    paddingVertical: spacing.lg,
  },
});
