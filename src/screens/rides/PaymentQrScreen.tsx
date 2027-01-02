import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import {
  AppBar,
  AppText,
  ChoiceChip,
  ChoiceChipGroup,
  ErrorState,
  InfoPanel,
  PaymentSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import { formatExactRupees } from '../../features/rides/fares';
import { upiPaymentUrl, type PaymentQr } from '../../features/rides/settlement';
import { usePaymentQr } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';
import { QrCodeView } from './QrCodeView';

/** Largest QR drawn; bigger than this doesn't scan better from a phone held nearby. */
const MAX_QR_SIZE = 300;

/** "268.05" from the database is exactly 26805 paise (two decimals are guaranteed). */
const paiseOf = (amount: string) => Number(amount.replace('.', ''));

/**
 * The creator's payment QR (VROAM-20 follow-up). At drop-off the creator shows a standard UPI
 * QR for one rider at a time, with that rider's exact amount, and the rider scans it with
 * their UPI app's own scanner. VROAM isn't in the money flow and learns nothing from the scan:
 * showing a QR changes no payment, the rider still reports paying, and only the creator
 * confirms on Payment status. The creator's UPI ID comes from get_payment_qr, stays in screen
 * memory and is drawn only inside the QR; it is never shown as text, stored or logged.
 * On an auto paid for as people get off (`meter`), whoever pays the driver shows it instead.
 */
export function PaymentQrScreen({ navigation, route }: RootStackScreenProps<'PaymentQr'>) {
  const { rideId, meter = false } = route.params;
  const { state, reload } = usePaymentQr(rideId, meter);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const { width } = useWindowDimensions();

  const rows = state.status === 'ready' && state.result.ok ? state.result.data : null;
  const selected = rows?.find((row) => row.fareShareId === chosenId) ?? rows?.[0] ?? null;
  const qrSize = Math.min(width - spacing.gutter * 2, MAX_QR_SIZE);

  return (
    <Screen
      testID="payment-qr-screen"
      header={<AppBar title="Payment QR" onBack={navigation.goBack} />}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading payment QR…" testID="payment-qr-loading">
          <PaymentSkeleton />
        </SkeletonArea>
      ) : !state.result.ok ? (
        state.result.error.kind === 'upiUnavailable' ? (
          <ErrorState
            status="UPI ID needed"
            title="Add your UPI ID to show a payment QR"
            description="Add your UPI ID, then come back here. Until then, riders can pay you in cash."
            retryLabel="Add UPI ID"
            onRetry={() => navigation.navigate('UpiId')}
          />
        ) : state.result.error.kind === 'notSettling' || state.result.error.kind === 'notFound' ? (
          <ErrorState
            status="Not available"
            title="No payment QR for this ride"
            description="A payment QR is shown only by the ride’s creator, after the fare is entered and before the ride ends."
          />
        ) : (
          <ErrorState
            status="Couldn’t load"
            title="Payment QR didn’t load"
            description={state.result.error.message}
            onRetry={reload}
          />
        )
      ) : !selected || !rows ? (
        <InfoPanel
          testID="payment-qr-none"
          title="Nobody needs to pay right now"
          message={
            meter
              ? 'Everyone who got off has reported paying or you’ve confirmed their payment.'
              : 'Every rider has reported paying or you’ve confirmed their payment. Check Payment status and confirm only what you received.'
          }
        />
      ) : (
        <>
          {rows.length > 1 ? (
            <ChoiceChipGroup label="Show the QR for">
              {rows.map((row) => (
                <ChoiceChip
                  key={row.fareShareId}
                  label={row.riderName}
                  selected={row.fareShareId === selected.fareShareId}
                  onPress={() => setChosenId(row.fareShareId)}
                />
              ))}
            </ChoiceChipGroup>
          ) : null}
          <RiderQr row={selected} size={qrSize} meter={meter} />
        </>
      )}
    </Screen>
  );
}

function RiderQr({ row, size, meter }: { row: PaymentQr; size: number; meter: boolean }) {
  const amount = formatExactRupees(paiseOf(row.amount));
  const steps = [
    `Ask ${row.riderName} to open their UPI app and tap Scan.`,
    `They scan this code. Their app fills in your UPI ID and ${amount}.`,
    'After paying, they tap “Report paid” in VROAM.',
    meter
      ? 'Go back and tap Received only after you see the money arrive.'
      : 'Confirm on Payment status only after you see the money arrive.',
  ];
  return (
    <View style={styles.qr} testID={`payment-qr-${row.fareShareId}`}>
      <View style={styles.heading} accessible>
        <AppText variant="section" align="center">
          {row.riderName} pays you
        </AppText>
        <AppText variant="celebration" align="center" testID="payment-qr-amount">
          {amount}
        </AppText>
      </View>
      <QrCodeView
        value={upiPaymentUrl(row)}
        size={size}
        accessibilityLabel={`Payment QR code for ${row.riderName}, ${amount}`}
        testID="payment-qr-code"
      />
      <View style={styles.steps}>
        {steps.map((step, index) => (
          <AppText key={step} variant="body">
            {index + 1}. {step}
          </AppText>
        ))}
      </View>
      <AppText variant="caption" color="secondary" align="center">
        VROAM doesn’t see UPI payments. Scanning or paying doesn’t confirm anything by itself.
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  qr: { gap: spacing.section },
  heading: { gap: spacing.sm },
  steps: { gap: spacing.md },
});
