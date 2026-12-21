import { useId, useState, type ComponentRef, type Ref } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { colors, radius, sizes, spacing, typography } from '../theme';
import { AppText } from './AppText';

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'placeholderTextColor'> {
  label: string;
  /** Validation message; when set the field is styled and announced as invalid. */
  error?: string;
  helperText?: string;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}

export function TextField({
  label,
  error,
  helperText,
  editable = true,
  onFocus,
  onBlur,
  ref,
  ...inputProps
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const messageId = useId();
  const message = error ?? helperText;

  return (
    <View style={styles.container}>
      <AppText variant="subtitle" color="secondary" nativeID={`${messageId}-label`}>
        {label}
      </AppText>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        accessibilityLabelledBy={`${messageId}-label`}
        accessibilityHint={error ? `Error: ${error}` : helperText}
        accessibilityState={{ disabled: !editable }}
        aria-invalid={Boolean(error)}
        editable={editable}
        placeholderTextColor={colors.textSecondary}
        maxFontSizeMultiplier={sizes.maxControlFontScale}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[
          styles.input,
          focused && styles.focused,
          error ? styles.invalid : null,
          !editable && styles.disabled,
        ]}
        {...inputProps}
      />
      {message ? (
        <AppText
          variant="micro"
          color={error ? 'danger' : 'secondary'}
          accessibilityLiveRegion={error ? 'polite' : 'none'}
        >
          {message}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm, alignSelf: 'stretch' },
  input: {
    ...typography.input,
    color: colors.textPrimary,
    minHeight: sizes.minTouchTarget,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
  },
  focused: { borderColor: colors.primary },
  invalid: { borderColor: colors.danger },
  disabled: { backgroundColor: colors.surfaceMuted, color: colors.textSecondary },
});
