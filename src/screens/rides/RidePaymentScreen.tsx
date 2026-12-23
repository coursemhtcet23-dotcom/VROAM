import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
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
  needsPayment,
  paymentStatusCopy,
  type MyPayment,
} from '../../features/rides/settlement';
import { useMyPayment } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

/**
 * A rider's own payment status (layout from Figma 14:77). VROAM holds no money: the rider pays
 * the creator directly, reports it, and only the creator can confirm or dispute it. Amounts
 * are exact (to the paisa) because they are what the rider actually pays.
 */
export function RidePaymentScreen({ navigation, route }: RootStackScreenProps<'RidePayment'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload } = useMyPayment(rideId);
  const [withdrawError, setWithdrawError] = useState<RideError | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const inFlight = useRef(false);

  const payment = state.status === 'ready' && state.result.ok ? state.result.data : null;
  const settling = payment?.rideStatus === 'awaiting_settlement';

  const withdraw = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setWithdrawing(true);
    setWithdrawError(null);
    const result = await repository.cancelPayment(rideId);
    inFlight.current = false;
    setWithdrawing(false);
    if (!result.ok) setWithdrawError(result.error);
    reload();
  };

  const footer = !payment ? undefined : (
    <View style={styles.actions}>
      {settling && needsPayment(payment.status) ? (
        <Button
          label="View payment options"
          onPress={() => navigation.navigate('PayShare', { rideId })}
        />
      ) : null}
      {settling && payment.status === 'payer_reported' ? (
        <Button
          label="I haven’t paid yet"
          variant="secondary"
          loading={withdrawing}
          accessibilityHint="Withdraws your payment report"
          onPress={() => void withdraw()}
        />
      ) : null}
      <Button
        label="View fare split"
        variant="secondary"
        onPress={() => navigation.navigate('FareSplit', { rideId })}
      />
    </View>
  );

  return (
    <Screen
      testID="ride-payment-screen"
      header={
        <AppBar title={rideReference(rideId)} subtitle="Your payment" onBack={navigation.goBack} />
      }
      footer={footer}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your payment…" testID="ride-payment-loading">
          <PaymentSkeleton />
        </SkeletonArea>
      ) : !state.result.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="Your payment didn’t load"
          description={state.result.error.message}
          onRetry={reload}
        />
      ) : !payment ? (
        <InfoPanel
          testID="no-payment-due"
          title="Nothing to pay"
          message="You don’t have a share to pay on this ride. Riders who travelled pay the creator after the fare is entered."
        />
      ) : (
        <PaymentDetails payment={payment} />
      )}
      {withdrawError ? (
        <InfoPanel
          tone="danger"
          live
          title="Report not withdrawn"
          message={withdrawError.message}
        />
      ) : null}
    </Screen>
  );
}

function heading(payment: MyPayment): { title: string; message: string } {
  const amount = formatExactRupees(payment.amountPaise);
  const creator = payment.creatorName;
  const method = payment.method ? methodLabel(payment.method) : 'your';
  switch (payment.status) {
    case 'payer_reported':
      return {
        title: `${amount} reported paid`,
        message: `You reported paying ${creator} by ${method}. It counts once ${creator} confirms they received it. VROAM doesn’t verify transfers.`,
      };
    case 'confirmed':
      return {
        title: `${amount} paid`,
        message: `${creator} confirmed receiving your payment. Nothing more to do.`,
      };
    case 'disputed':
      return {
        title: `${amount} disputed`,
        message: `${creator} hasn’t received your ${method} payment. Check with them, pay if you still need to, then report it again.`,
      };
    default:
      return {
        title: `${amount} still to pay`,
        message: `Your share is still unpaid. Pay ${creator}, then report your payment for the creator to confirm.`,
      };
  }
}

function PaymentDetails({ payment }: { payment: MyPayment }) {
  const copy = paymentStatusCopy[payment.status];
  const { title, message } = heading(payment);
  const unpaid = needsPayment(payment.status);
  return (
    <>
      <View style={styles.heading} testID={`payment-status-${payment.status}`}>
        <StatusPill label={copy.label} tone={copy.tone} />
        <AppText variant="title" accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="subtitle" color="secondary">
          {message}
        </AppText>
      </View>
      <SummaryCard
        title="Settlement summary"
        testID="payment-summary"
        rows={[
          { label: 'Total cab fare', value: formatExactRupees(payment.farePaise) },
          { label: 'Owed to creator', value: formatExactRupees(payment.owedToCreatorPaise) },
          {
            label: unpaid ? 'Your unpaid share' : 'Your share',
            value: formatExactRupees(payment.amountPaise),
          },
        ]}
      />
      {unpaid && payment.rideStatus === 'awaiting_settlement' ? (
        <InfoPanel
          title="Already paid?"
          message={`Report it instead of paying again. If the amount looks wrong, talk to ${payment.creatorName} before you pay.`}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing.md },
  actions: { gap: spacing.md },
});
