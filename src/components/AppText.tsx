import { StyleSheet, Text, type TextProps } from 'react-native';

import { colors, typography, type TypographyVariant } from '../theme';

type TextColor = 'primary' | 'secondary' | 'brand' | 'onPrimary' | 'success' | 'danger';

const colorMap: Record<TextColor, string> = {
  primary: colors.textPrimary,
  secondary: colors.textSecondary,
  brand: colors.primary,
  onPrimary: colors.textOnPrimary,
  success: colors.success,
  danger: colors.danger,
};

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
  color?: TextColor;
  align?: 'left' | 'center' | 'right';
}

/** Text with a typography token applied. Dynamic type stays enabled by default. */
export function AppText({
  variant = 'body',
  color = 'primary',
  align,
  style,
  ...rest
}: AppTextProps) {
  return (
    <Text
      style={[
        typography[variant],
        { color: colorMap[color] },
        align ? { textAlign: align } : null,
        styles.base,
        style,
      ]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  base: { includeFontPadding: false },
});
