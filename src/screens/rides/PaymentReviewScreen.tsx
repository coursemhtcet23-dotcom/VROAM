import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ConfirmationSheet,
  ErrorState,
  InfoPanel,
  PaymentSkeleton,
  Screen,
  SkeletonArea,
  StatusPill,
  SummaryCard,
} from '../../components';
import { formatExactRupees } from '../../features/rides/fares';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import {
  methodLabel,
  paymentStatusCopy,
  type Settlement,
  type SettlementPayment,
} from '../../features/rides/settlement';
import { useSettlement } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

/**
 * The creator reviews one rider's payment (layout from Figma 14:81). Only the creator can
 * confirm receipt or mark it not received; VROAM never sees the transfer itself, so the
 * creator confirms only after checking they received the money. Confirmation is final, so it
 * is asked again first: check the bank or UPI app, not a screenshot (VROAM-20).
 */
export function PaymentReviewScreen({ navigation, route }: RootStackScreenProps<'PaymentReview'>) {
  const repository = useRidesRepository();
  const { rideId, fareShareId } = route.params;
  const { state, reload } = useSettlement(rideId);
  const [actionError, setActionError] = useState<RideError | null>(null);
  const [busy, setBusy] = useState<'confirm' | 'dispute' | null>(null);
  const [askingToConfirm, setAskingToConfirm] = useState(false);
  const inFlight = useRef(false);

  const settlement = state.status === 'ready' && state.result.ok ? state.result.data : null;
  const payment = settlement?.payments.find((p) => p.fareShareId === fareShareId) ?? null;
  const settling = settlement?.rideStatus === 'awaiting_settlement';

  const act = async (kind: 'confirm' | 'dispute', paymentId: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setActionError(null);
    const result =
      kind === 'confirm'
        ? await repository.confirmPayment(paymentId)
        : await repository.disputePayment(paymentId);
    inFlight.current = false;
    setBusy(null);
    setAskingToConfirm(false);
    if (result.ok) {
      navigation.goBack();
      return;
    }
    setActionError(result.error);
    reload();
  };

  const paymentId = payment?.paymentId ?? null;
  const canConfirm =
    settling && (payment?.status === 'payer_reported' || payment?.status === 'disputed');
  const canDispute = settling && payment?.status === 'payer_reported';

  const footer = !payment ? undefined : (
    <View style={styles.actions}>
      {canConfirm && paymentId ? (
        <Button
          label="Confirm payment"
          variant="success"
          loading={busy === 'confirm'}
          disabled={busy !== null}
          accessibilityHint="Asks you to check that you received this money. This can’t be undone."
          onPress={() => {
            setActionError(null);
            setAskingToConfirm(true);
          }}
        />
      ) : null}
      {canDispute && paymentId ? (
        <Button
          label="Not received"
          variant="secondary"
          loading={busy === 'dispute'}
          disabled={busy !== null}
          accessibilityHint="Tells the rider you haven’t received this payment"
          onPress={() => void act('dispute', paymentId)}
        />
      ) : null}
      <Button label="Back to settlement" variant="secondary" onPress={navigation.goBack} />
    </View>
  );

  return (
    <Screen
      testID="payment-review-screen"
      header={
        <AppBar title={rideReference(rideId)} subtitle="Rider payment" onBack={navigation.goBack} />
      }
      footer={footer}
    >
      {payment && paymentId ? (
        <ConfirmationSheet
          visible={askingToConfirm}
          title={`Did you receive ${formatExactRupees(payment.amountPaise)} from ${payment.riderName}?`}
          message="Check your bank or UPI app for the money, not a screenshot. A confirmed payment can’t be undone."
          confirmLabel="Yes, I received it"
          cancelLabel="Not yet"
          confirmVariant="success"
          busy={busy === 'confirm'}
          onConfirm={() => void act('confirm', paymentId)}
          onCancel={() => setAskingToConfirm(false)}
        />
      ) : null}
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading payment…" testID="payment-review-loading">
          <PaymentSkeleton />
        </SkeletonArea>
      ) : !state.result.ok || !settlement || !payment ? (
        <ErrorState
          status="Couldn’t load"
          title="This payment didn’t load"
          description={
            state.status === 'ready' && !state.result.ok
              ? state.result.error.message
              : 'This payment isn’t part of the ride’s settlement.'
          }
          onRetry={reload}
        />
      ) : (
        <Review settlement={settlement} payment={payment} />
      )}
      {actionError ? (
        <InfoPanel tone="danger" live title="Payment not updated" message={actionError.message} />
      ) : null}
    </Screen>
  );
}

function heading(payment: SettlementPayment): { title: string; message: string } {
  const amount = formatExactRupees(payment.amountPaise);
  const rider = payment.riderName;
  const method = payment.method ? ` by ${methodLabel(payment.method)}` : '';
  switch (payment.status) {
    case 'payer_reported':
      return {
        title: `${amount} reported paid`,
        message: `${rider} reported paying you${method}. It isn’t counted as collected until you confirm it.`,
      };
    case 'disputed':
      return {
        title: `${amount} not received`,
        message: `You marked this payment as not received. It isn’t confirmed or counted toward the collected total. ${rider} can report it again after paying.`,
      };
    case 'confirmed':
      return {
        title: `${amount} confirmed`,
        message: `You confirmed receiving ${rider}’s payment${method}. Confirmed payments can’t be changed.`,
      };
    default:
      return {
        title: `${amount} not paid yet`,
        message: `${rider} hasn’t reported a payment. You can confirm it once they report it.`,
      };
  }
}

function Review({ settlement, payment }: { settlement: Settlement; payment: SettlementPayment }) {
  const copy = paymentStatusCopy[payment.status];
  const { title, message } = heading(payment);
  const rows = [
    { label: 'Rider', value: payment.riderName },
    { label: 'Amount', value: formatExactRupees(payment.amountPaise) },
    ...(payment.method ? [{ label: 'Method', value: methodLabel(payment.method) }] : []),
    {
      label: 'Confirmed by creator',
      value: `${formatExactRupees(settlement.collectedPaise)} / ${formatExactRupees(settlement.owedPaise)}`,
    },
    ...(settlement.disputedPaise > 0
      ? [{ label: 'Disputed', value: formatExactRupees(settlement.disputedPaise) }]
      : []),
  ];
  const reviewable = payment.status === 'payer_reported' || payment.status === 'disputed';
  return (
    <>
      <View style={styles.heading} testID={`review-status-${payment.status}`}>
        <StatusPill label={copy.label} tone={copy.tone} />
        <AppText variant="title" accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="subtitle" color="secondary">
          {message}
        </AppText>
      </View>
      <SummaryCard title="Settlement summary" rows={rows} testID="review-summary" />
      {reviewable && settlement.rideStatus === 'awaiting_settlement' ? (
        <InfoPanel
          title="What happens next"
          message="Confirm only after checking that you received the money. VROAM doesn’t verify transfers, and a confirmed payment can’t be changed."
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing.md },
  actions: { gap: spacing.md },
});
