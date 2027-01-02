import { useId } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { AppText } from '../../components';
import { colors, radius, sizes, spacing, typography } from '../../theme';

export interface AmountFieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  onSubmit: () => void;
  error: string | null;
  testID: string;
}

/** A large rupee amount (Figma 2:54): the actual fare, or the amount on an auto's meter. */
export function AmountField({
  label,
  value,
  onChangeText,
  onSubmit,
  error,
  testID,
}: AmountFieldProps) {
  const messageId = useId();
  return (
    <View style={styles.field}>
      <AppText variant="subtitle" color="secondary" nativeID={`${messageId}-label`}>
        {label}
      </AppText>
      <View style={[styles.amountBox, error ? styles.amountInvalid : null]}>
        <AppText style={styles.amountText} accessibilityElementsHidden>
          ₹
        </AppText>
        <TextInput
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          onSubmitEditing={onSubmit}
          keyboardType="decimal-pad"
          inputMode="decimal"
          returnKeyType="next"
          placeholder="0"
          placeholderTextColor={colors.textSecondary}
          maxLength={14}
          maxFontSizeMultiplier={sizes.maxControlFontScale}
          accessibilityLabel={`${label}, in rupees`}
          accessibilityHint={error ? `Error: ${error}` : undefined}
          aria-invalid={Boolean(error)}
          style={[styles.amountText, styles.amountInput]}
        />
      </View>
      {error ? (
        <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.md },
  amountBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 60,
    paddingHorizontal: spacing.xxl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  amountInvalid: { borderColor: colors.danger },
  amountText: { ...typography.title, color: colors.textPrimary },
  amountInput: { flex: 1, paddingVertical: spacing.md },
});
