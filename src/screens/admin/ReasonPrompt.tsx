import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, InfoPanel, TextField, type ButtonVariant } from '../../components';
import { REASON_MAX, reasonError } from '../../features/admin/admin';
import { colors, radius, spacing } from '../../theme';

export interface ReasonPromptProps {
  /** What is about to happen, e.g. "Approve Alice for Beta?". */
  title: string;
  /** What the action does, shown under the title. */
  message?: string;
  confirmLabel: string;
  confirmVariant?: Extract<ButtonVariant, 'primary' | 'destructive' | 'success'>;
  busy: boolean;
  /** Server error from the last attempt, shown above the buttons. */
  error: string | null;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
  testID?: string;
}

/**
 * Inline confirmation for an admin action. Every admin change needs a reason, which the
 * database stores with the actor and time in the audit log.
 */
export function ReasonPrompt({
  title,
  message,
  confirmLabel,
  confirmVariant = 'primary',
  busy,
  error,
  onConfirm,
  onCancel,
  testID,
}: ReasonPromptProps) {
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const invalid = submitted ? reasonError(reason) : undefined;

  const confirm = () => {
    setSubmitted(true);
    if (reasonError(reason) === undefined) onConfirm(reason);
  };

  return (
    <View style={styles.card} testID={testID}>
      <AppText variant="label" accessibilityRole="header">
        {title}
      </AppText>
      {message ? (
        <AppText variant="caption" color="secondary">
          {message}
        </AppText>
      ) : null}
      <TextField
        label="Reason"
        helperText="Recorded in the audit log with your name and the time."
        error={invalid}
        value={reason}
        onChangeText={setReason}
        maxLength={REASON_MAX}
        multiline
        editable={!busy}
      />
      {error ? <InfoPanel tone="danger" live title="Not saved" message={error} /> : null}
      <View style={styles.actions}>
        <Button label={confirmLabel} variant={confirmVariant} loading={busy} onPress={confirm} />
        <Button label="Cancel" variant="tertiary" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.lg,
    padding: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  actions: { gap: spacing.md },
});
