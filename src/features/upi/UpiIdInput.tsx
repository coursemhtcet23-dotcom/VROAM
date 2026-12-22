import Ionicons from '@expo/vector-icons/Ionicons';
import { useId, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText, TextField } from '../../components';
import { colors, radius, sizes, spacing, typography } from '../../theme';
import { UpiHandlePicker } from './UpiHandlePicker';
import {
  previewUpiId,
  resolveOtherHandle,
  splitNameField,
  type HandleChoice,
  type UpiIdDraft,
  type UpiIdErrors,
} from './upiId';

export interface UpiIdInputProps {
  label: string;
  draft: UpiIdDraft;
  onChange: (draft: UpiIdDraft) => void;
  errors: UpiIdErrors;
  /** A listed handle selected for an "Other" entry, from the screen's last check. */
  matchedHandle?: string;
  editable?: boolean;
  onSubmitEditing?: () => void;
}

/**
 * UPI ID input used in setup and Profile (VROAM-15): name part, a fixed @, and a searchable
 * handle dropdown with "Other". Picking a handle only helps typing; it verifies nothing.
 */
export function UpiIdInput({
  label,
  draft,
  onChange,
  errors,
  matchedHandle,
  editable = true,
  onSubmitEditing,
}: UpiIdInputProps) {
  const labelId = useId();
  const [picking, setPicking] = useState(false);
  const [focused, setFocused] = useState(false);
  const [localMatch, setLocalMatch] = useState<string | undefined>();
  const matched = localMatch ?? matchedHandle;
  const preview = previewUpiId(draft);

  const handleText =
    draft.choice.kind === 'listed'
      ? `@${draft.choice.handle}`
      : draft.choice.kind === 'other'
        ? 'Other'
        : 'Choose';

  const changeName = (text: string) => {
    setLocalMatch(undefined);
    const next = { ...draft, name: text };
    // A pasted full UPI ID is split at once; a typed one is split when the field loses focus.
    const pasted = text.length - draft.name.length > 1 && text.includes('@');
    onChange(pasted ? splitNameField(next) : next);
  };

  const selectHandle = (choice: HandleChoice, otherPrefill?: string) => {
    setPicking(false);
    setLocalMatch(undefined);
    onChange({
      ...draft,
      choice,
      otherHandle: choice.kind === 'other' ? (otherPrefill ?? draft.otherHandle) : '',
    });
  };

  const tidyOther = () => {
    const result = resolveOtherHandle(draft);
    setLocalMatch(result.matched);
    if (result.draft !== draft) onChange(result.draft);
  };

  return (
    <View style={styles.container}>
      <AppText variant="subtitle" color="secondary" nativeID={`${labelId}-label`}>
        {label}
      </AppText>
      <View style={styles.row}>
        <TextInput
          testID="upi-name-input"
          accessibilityLabel={`${label}, part before @`}
          accessibilityHint={errors.name ? `Error: ${errors.name}` : 'For example, yourname'}
          aria-invalid={Boolean(errors.name)}
          editable={editable}
          value={draft.name}
          onChangeText={changeName}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            const split = splitNameField(draft);
            if (split !== draft) onChange(split);
          }}
          placeholder="yourname"
          placeholderTextColor={colors.textSecondary}
          maxFontSizeMultiplier={sizes.maxControlFontScale}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          keyboardType="email-address"
          returnKeyType="done"
          onSubmitEditing={onSubmitEditing}
          style={[
            styles.input,
            styles.part,
            focused && styles.focused,
            errors.name ? styles.invalid : null,
          ]}
        />
        <AppText
          variant="input"
          color="secondary"
          importantForAccessibility="no"
          accessibilityElementsHidden
          maxFontSizeMultiplier={sizes.maxControlFontScale}
        >
          @
        </AppText>
        <Pressable
          testID="upi-handle-button"
          accessibilityRole="button"
          accessibilityLabel={`UPI handle, part after @: ${
            draft.choice.kind === 'none' ? 'not chosen' : handleText
          }`}
          accessibilityHint={
            errors.handle && draft.choice.kind !== 'other'
              ? `Error: ${errors.handle}`
              : 'Opens a searchable list of UPI handles'
          }
          disabled={!editable}
          onPress={() => setPicking(true)}
          style={({ pressed }) => [
            styles.input,
            styles.part,
            styles.handleButton,
            errors.handle && draft.choice.kind !== 'other' ? styles.invalid : null,
            pressed && styles.pressed,
          ]}
        >
          <AppText
            variant="input"
            color={draft.choice.kind === 'none' ? 'secondary' : 'primary'}
            numberOfLines={1}
            style={styles.handleText}
            maxFontSizeMultiplier={sizes.maxControlFontScale}
          >
            {handleText}
          </AppText>
          <Ionicons name="chevron-down" size={sizes.listIcon} color={colors.textSecondary} />
        </Pressable>
      </View>
      {errors.name ? (
        <AppText variant="micro" color="danger" accessibilityLiveRegion="polite">
          {errors.name}
        </AppText>
      ) : null}
      {draft.choice.kind === 'other' ? (
        <TextField
          testID="upi-other-input"
          label="Your handle (the part after @)"
          value={draft.otherHandle}
          onChangeText={(text) => {
            setLocalMatch(undefined);
            onChange({ ...draft, otherHandle: text });
          }}
          onBlur={tidyOther}
          error={errors.handle}
          helperText="Check the spelling. VROAM can’t check that this handle exists."
          placeholder="bankname"
          editable={editable}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          keyboardType="email-address"
          returnKeyType="done"
          onSubmitEditing={onSubmitEditing}
        />
      ) : errors.handle ? (
        <AppText variant="micro" color="danger" accessibilityLiveRegion="polite">
          {errors.handle}
        </AppText>
      ) : null}
      {matched && draft.choice.kind === 'listed' && draft.choice.handle === matched ? (
        <AppText
          variant="micro"
          color="secondary"
          accessibilityLiveRegion="polite"
          testID="upi-handle-matched"
        >
          {`@${matched} is in the list, so it’s been selected for you.`}
        </AppText>
      ) : null}
      {preview ? (
        <View style={styles.preview} testID="upi-id-preview" accessible>
          <AppText variant="caption" color="secondary">
            Your UPI ID will be
          </AppText>
          <AppText variant="label" selectable>
            {preview}
          </AppText>
        </View>
      ) : null}
      <AppText variant="micro" color="secondary">
        We only check the format. Choosing a handle doesn’t confirm the account or that it can
        receive money.
      </AppText>
      <UpiHandlePicker
        visible={picking}
        choice={draft.choice}
        onSelect={selectHandle}
        onClose={() => setPicking(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm, alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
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
  part: { flex: 1, minWidth: 0 },
  handleButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  handleText: { flex: 1 },
  focused: { borderColor: colors.primary },
  invalid: { borderColor: colors.danger },
  pressed: { backgroundColor: colors.surfaceMuted },
  preview: {
    gap: spacing.xxs,
    padding: spacing.lg,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
  },
});
