import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import { AppText, Button } from '../../components';
import { formatExactRupees, formatUpiAmount } from '../../features/rides/fares';
import { colors, radius, spacing } from '../../theme';

/** How long "Copied" stays on screen. */
const COPIED_MS = 3000;

type CopyTarget = 'upi' | 'amount';
type CopyOutcome = { target: CopyTarget; ok: boolean };

const copiedCopy: Record<CopyTarget, string> = {
  upi: 'UPI ID copied',
  amount: 'Amount copied',
};

export interface ManualUpiPaymentProps {
  creatorName: string;
  amountPaise: number;
  /**
   * The creator's UPI ID, only once the rider chose to use it (from `start_upi_payment`).
   * Kept in screen memory only: never logged, stored on the device or shown anywhere else.
   */
  upiId: string | null;
  revealing: boolean;
  disabled: boolean;
  onReveal: () => void;
}

/**
 * "Or pay from any UPI app" (VROAM-20): for when a UPI app declines a payment opened from
 * VROAM. The rider copies the creator's UPI ID and the exact amount, pays from inside their
 * own UPI app, then reports it. Copying changes nothing about the payment.
 */
export function ManualUpiPayment({
  creatorName,
  amountPaise,
  upiId,
  revealing,
  disabled,
  onReveal,
}: ManualUpiPaymentProps) {
  const [copied, setCopied] = useState<CopyOutcome | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const amount = formatExactRupees(amountPaise);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async (target: CopyTarget, text: string) => {
    let ok: boolean;
    try {
      ok = await Clipboard.setStringAsync(text);
    } catch {
      // The copied text is private (a UPI ID), so the failure is shown, not logged.
      ok = false;
    }
    if (timer.current) clearTimeout(timer.current);
    setCopied({ target, ok });
    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
    AccessibilityInfo.announceForAccessibility(ok ? copiedCopy[target] : 'Couldn’t copy');
  };

  return (
    <View style={styles.card} testID="manual-upi">
      <AppText variant="section" accessibilityRole="header">
        Or pay from any UPI app
      </AppText>
      <AppText variant="subtitle" color="secondary">
        If your UPI app declines the payment, pay {creatorName} from inside the app instead.
      </AppText>

      <View style={styles.field}>
        <AppText variant="captionMedium" color="secondary">
          Pay to
        </AppText>
        <AppText variant="subtitleStrong">{creatorName}</AppText>
      </View>

      <View style={styles.field}>
        <AppText variant="captionMedium" color="secondary">
          UPI ID
        </AppText>
        {upiId ? (
          <>
            <AppText variant="subtitleStrong" testID="manual-upi-id">
              {upiId}
            </AppText>
            <Button
              label="Copy UPI ID"
              variant="secondary"
              disabled={disabled}
              onPress={() => void copy('upi', upiId)}
            />
          </>
        ) : (
          <Button
            label="Show UPI ID"
            variant="secondary"
            loading={revealing}
            disabled={disabled}
            accessibilityHint={`Shows ${creatorName}’s UPI ID so you can pay it from your UPI app`}
            onPress={onReveal}
          />
        )}
      </View>

      <View style={styles.field}>
        <AppText variant="captionMedium" color="secondary">
          Exact amount
        </AppText>
        <AppText variant="subtitleStrong" testID="manual-upi-amount">
          {amount}
        </AppText>
        <Button
          label="Copy amount"
          variant="secondary"
          disabled={disabled}
          onPress={() => void copy('amount', formatUpiAmount(amountPaise))}
        />
      </View>

      {copied ? (
        <AppText
          variant="captionMedium"
          color={copied.ok ? 'success' : 'danger'}
          testID="manual-upi-copied"
        >
          {copied.ok ? 'Copied' : 'Couldn’t copy. Try again.'}
        </AppText>
      ) : null}

      <View style={styles.steps} testID="manual-upi-steps">
        {[
          'Open your UPI app yourself.',
          'Choose to pay a UPI ID.',
          'Paste the UPI ID.',
          `Check that the name is ${creatorName} and the amount is ${amount}.`,
          'Pay.',
          'Come back here and tap “Report paid”.',
        ].map((step, index) => (
          <AppText key={step} variant="caption" color="secondary">
            {`${index + 1}. ${step}`}
          </AppText>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.lg,
  },
  field: { gap: spacing.xs },
  steps: { gap: spacing.xs },
});
