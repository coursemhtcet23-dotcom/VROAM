import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, radius, sizes, spacing } from '../theme';
import { AppText } from './AppText';

export type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'success' | 'tertiary';

interface VariantStyle {
  background: string;
  border?: string;
  text: string;
}

const variantStyles: Record<ButtonVariant, VariantStyle> = {
  primary: { background: colors.primary, text: colors.textOnPrimary },
  secondary: { background: colors.surface, border: colors.border, text: colors.primary },
  destructive: { background: colors.danger, text: colors.textOnPrimary },
  success: { background: colors.success, text: colors.textOnPrimary },
  tertiary: { background: colors.surface, text: colors.textPrimary },
};

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  /** Optional leading element such as an icon. */
  leading?: ReactNode;
  accessibilityHint?: string;
  testID?: string;
  style?: ViewStyle;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  leading,
  accessibilityHint,
  testID,
  style,
}: ButtonProps) {
  const palette = variantStyles[variant];
  const inactive = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: palette.background,
          borderColor: palette.border ?? palette.background,
          borderWidth: palette.border ? StyleSheet.hairlineWidth * 2 : 0,
        },
        inactive && styles.inactive,
        pressed && !inactive && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.text} accessibilityElementsHidden />
      ) : (
        <View style={styles.content}>
          {leading}
          <AppText
            variant="label"
            style={{ color: palette.text }}
            numberOfLines={2}
            align="center"
            maxFontSizeMultiplier={sizes.maxControlFontScale}
          >
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: sizes.buttonHeight,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  inactive: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
});
