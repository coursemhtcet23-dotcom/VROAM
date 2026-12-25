import { StyleSheet, View } from 'react-native';

import { AppText, BottomSheet, Button } from '../../components';
import { formatExactRupees } from '../../features/rides/fares';
import type { UpiApp } from '../../features/rides/upiHandoff';
import { colors, radius, spacing } from '../../theme';

/** Whether the last tap copied the UPI ID. */
export type UpiCopyState = 'copied' | 'failed' | null;

export interface ManualUpiPaymentProps {
  creatorName: string;
  amountPaise: number;
  /**
   * The creator's UPI ID, only after the rider tapped the button (from `start_upi_payment`).
   * Kept in screen memory only: never logged, stored on the device or shown anywhere else.
   */
  upiId: string | null;
  copyState: UpiCopyState;
  busy: boolean;
  disabled: boolean;
  onCopyAndOpen: () => void;
  /** The installed UPI apps to choose from, when there is more than one; null hides the list. */
  appChoices: UpiApp[] | null;
  onChooseApp: (app: UpiApp) => void;
  onCloseApps: () => void;
}

/**
 * "Copy the UPI ID and pay" (VROAM-20): for when the rider can't scan the creator's payment
 * QR, for example because they're no longer together. One tap copies the creator's UPI ID and
 * opens a UPI app at its home screen (the only one installed, or the one the rider picks); the
 * rider pastes the ID, types the amount shown here, pays, and reports it. Opening the app
 * sends it nothing: VROAM never opens a UPI app with a payment link, because some apps, like
 * Google Pay, decline payments opened that way.
 */
export function ManualUpiPayment({
  creatorName,
  amountPaise,
  upiId,
  copyState,
  busy,
  disabled,
  onCopyAndOpen,
  appChoices,
  onChooseApp,
  onCloseApps,
}: ManualUpiPaymentProps) {
  const amount = formatExactRupees(amountPaise);

  return (
    <View style={upiCardStyle.card} testID="manual-upi">
      <AppText variant="section" accessibilityRole="header">
        Or copy the UPI ID and pay
      </AppText>
      <AppText variant="subtitle" color="secondary">
        If you can’t scan the QR, copy {creatorName}’s UPI ID and pay from inside your UPI app.
      </AppText>

      <View style={styles.amount} accessible testID="manual-upi-amount">
        <AppText variant="captionMedium" color="secondary">
          Type this amount
        </AppText>
        <AppText variant="title">{amount}</AppText>
        <AppText variant="caption" color="secondary">
          to {creatorName}
        </AppText>
      </View>

      <Button
        label="Copy UPI ID and open UPI app"
        variant="secondary"
        loading={busy}
        disabled={disabled}
        accessibilityHint={`Copies ${creatorName}’s UPI ID and opens a UPI app so you can pay it`}
        onPress={onCopyAndOpen}
        testID="manual-upi-copy-open"
      />

      {upiId && copyState ? (
        <View style={styles.result} testID="manual-upi-result">
          <AppText variant="captionMedium" color={copyState === 'copied' ? 'success' : 'danger'}>
            {copyState === 'copied'
              ? 'UPI ID copied'
              : 'Couldn’t copy. Type this UPI ID in your UPI app, or try again.'}
          </AppText>
          <AppText variant="subtitleStrong" testID="manual-upi-id">
            {upiId}
          </AppText>
        </View>
      ) : null}

      <View style={upiCardStyle.steps} testID="manual-upi-steps">
        {[
          'Tap “Copy UPI ID and open UPI app”.',
          'In the UPI app, choose to pay a UPI ID.',
          'Paste the UPI ID.',
          `Type ${amount}.`,
          `Check that the name is ${creatorName}, then pay.`,
          'Come back here and tap “Report paid”.',
        ].map((step, index) => (
          <AppText key={step} variant="caption" color="secondary">
            {`${index + 1}. ${step}`}
          </AppText>
        ))}
      </View>

      <BottomSheet
        visible={appChoices !== null}
        title="Open which UPI app?"
        onClose={onCloseApps}
        testID="manual-upi-apps"
      >
        <AppText variant="subtitle" color="secondary">
          The UPI ID is copied. Pick the app you pay with, then paste it there.
        </AppText>
        {(appChoices ?? []).map((app) => (
          <Button
            key={app.packageName}
            label={app.label}
            variant="secondary"
            accessibilityHint={`Opens ${app.label}`}
            onPress={() => onChooseApp(app)}
          />
        ))}
      </BottomSheet>
    </View>
  );
}

export const upiCardStyle = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.lg,
  },
  steps: { gap: spacing.xs },
});

const styles = StyleSheet.create({
  amount: { gap: spacing.xs, alignItems: 'center' },
  result: { gap: spacing.xs },
});
