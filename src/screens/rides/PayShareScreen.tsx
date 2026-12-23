import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  Divider,
  ErrorState,
  InfoPanel,
  PaymentSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { formatExactRupees } from '../../features/rides/fares';
import type { RideError } from '../../features/rides/ridesRepository';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import {
  needsPayment,
  paymentStatusCopy,
  type MyPayment,
  type PaymentMethod,
} from '../../features/rides/settlement';
import { openUpiApp } from '../../features/rides/upiHandoff';
import { useMyPayment } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type Notice = { title: string; message: string };

/**
 * Pay your share (Figma 2:62 UPI, 2:66 cash). UPI opens an external UPI app with the creator
 * as payee and the exact amount, for the payer to check and approve there. Neither opening
 * nor returning from that app changes the payment: the rider reports it, and only the
 * creator can confirm it. The creator's UPI ID is fetched only for the handoff and is never
 * shown, stored or logged here.
 */
export function PayShareScreen({ navigation, route }: RootStackScreenProps<'PayShare'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload } = useMyPayment(rideId);
  const { state: profileState } = useOnboarding();
  const [chosen, setChosen] = useState<PaymentMethod | null>(null);
  const [handedOff, setHandedOff] = useState(false);
  const [busy, setBusy] = useState<'upi' | 'report' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<RideError | null>(null);
  const inFlight = useRef(false);

  const payment = state.status === 'ready' && state.result.ok ? state.result.data : null;
  const upiAvailable = payment?.payeeUpiAvailable ?? false;
  const method: PaymentMethod = chosen ?? (upiAvailable ? 'upi' : 'cash');
  const payable =
    payment !== null &&
    payment.rideStatus === 'awaiting_settlement' &&
    needsPayment(payment.status);
  const name =
    profileState.status === 'ready' ? (profileState.snapshot.profile?.displayName ?? null) : null;

  const run = async (kind: 'upi' | 'report', action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setError(null);
    setNotice(null);
    await action();
    inFlight.current = false;
    setBusy(null);
  };

  const openUpi = () =>
    run('upi', async () => {
      const handoff = await repository.startUpiPayment(rideId);
      if (!handoff.ok) {
        setError(handoff.error);
        if (handoff.error.kind === 'upiUnavailable') setChosen('cash');
        reload();
        return;
      }
      const opened = await openUpiApp(handoff.data);
      if (opened === 'unavailable') {
        setNotice({
          title: 'No UPI app found',
          message: 'Install a UPI app to pay by UPI, or pay in cash instead.',
        });
        return;
      }
      setHandedOff(true);
    });

  const report = () =>
    run('report', async () => {
      const result = await repository.reportPayment(rideId, method);
      if (!result.ok) {
        setError(result.error);
        reload();
        return;
      }
      navigation.goBack();
    });

  const selectMethod = (next: PaymentMethod) => {
    setChosen(next);
    setHandedOff(false);
    setNotice(null);
    setError(null);
  };

  const footer =
    !payable || !payment ? undefined : method === 'cash' ? (
      <Button
        label="Report cash payment"
        variant="success"
        loading={busy === 'report'}
        disabled={busy !== null}
        onPress={() => void report()}
      />
    ) : (
      <View style={styles.actions}>
        {handedOff ? (
          <>
            <Button
              label="Report paid"
              loading={busy === 'report'}
              disabled={busy !== null}
              onPress={() => void report()}
            />
            <Button
              label="Open UPI app again"
              variant="secondary"
              loading={busy === 'upi'}
              disabled={busy !== null}
              onPress={() => void openUpi()}
            />
          </>
        ) : (
          <>
            <Button
              label={`Open UPI app to pay ${formatExactRupees(payment.amountPaise)}`}
              loading={busy === 'upi'}
              disabled={busy !== null}
              onPress={() => void openUpi()}
            />
            <Button
              label="Report paid"
              variant="secondary"
              loading={busy === 'report'}
              disabled={busy !== null}
              accessibilityHint="Use this if you already paid by UPI"
              onPress={() => void report()}
            />
          </>
        )}
      </View>
    );

  return (
    <Screen
      testID="pay-share-screen"
      header={
        <AppBar
          title={name ? `${name} · Ride payment` : 'Ride payment'}
          onBack={navigation.goBack}
        />
      }
      footer={footer}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your share…" testID="pay-share-loading">
          <PaymentSkeleton />
        </SkeletonArea>
      ) : !state.result.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="Your share didn’t load"
          description={state.result.error.message}
          onRetry={reload}
        />
      ) : !payment ? (
        <InfoPanel title="Nothing to pay" message="You don’t have a share to pay on this ride." />
      ) : (
        <>
          <View style={styles.amount} accessible>
            <AppText variant="celebration" align="center" testID="pay-amount">
              {formatExactRupees(payment.amountPaise)}
            </AppText>
            <AppText variant="subtitle" color="secondary" align="center">
              Your share, payable to {payment.creatorName}
            </AppText>
          </View>
          <Divider />
          {!payable ? (
            <InfoPanel
              testID="pay-not-needed"
              title={paymentStatusCopy[payment.status].label}
              message={
                payment.rideStatus === 'awaiting_settlement'
                  ? 'There’s nothing to pay right now. Check your payment status for details.'
                  : 'This ride is no longer being settled, so payments can’t change.'
              }
            />
          ) : (
            <PayOptions
              payment={payment}
              method={method}
              handedOff={handedOff}
              onSelect={selectMethod}
            />
          )}
          {notice ? (
            <InfoPanel tone="danger" live title={notice.title} message={notice.message} />
          ) : null}
          {error ? (
            <InfoPanel
              tone="danger"
              live
              title={
                error.kind === 'upiUnavailable' ? 'UPI isn’t available' : 'Payment not updated'
              }
              message={error.message}
            />
          ) : null}
          <AppText variant="micro" color="secondary" align="center">
            Total cab fare {formatExactRupees(payment.farePaise)} · Amount owed to creator{' '}
            {formatExactRupees(payment.owedToCreatorPaise)}
          </AppText>
        </>
      )}
    </Screen>
  );
}

function PayOptions({
  payment,
  method,
  handedOff,
  onSelect,
}: {
  payment: MyPayment;
  method: PaymentMethod;
  handedOff: boolean;
  onSelect: (method: PaymentMethod) => void;
}) {
  const creator = payment.creatorName;
  const amount = formatExactRupees(payment.amountPaise);
  return (
    <>
      <ChoiceChipGroup label="Payment method">
        <ChoiceChip
          label="UPI"
          selected={method === 'upi'}
          disabled={!payment.payeeUpiAvailable}
          accessibilityHint={
            payment.payeeUpiAvailable ? undefined : `${creator} hasn’t added a UPI ID`
          }
          onPress={() => onSelect('upi')}
        />
        <ChoiceChip label="Cash" selected={method === 'cash'} onPress={() => onSelect('cash')} />
      </ChoiceChipGroup>
      {!payment.payeeUpiAvailable ? (
        <InfoPanel
          testID="upi-not-available"
          title="UPI isn’t available"
          message={`${creator} hasn’t added a UPI ID VROAM can use. Pay in cash instead.`}
        />
      ) : null}
      {method === 'cash' ? (
        <View style={styles.copy} testID="pay-cash">
          <AppText variant="section" align="center">
            Pay cash to {creator}
          </AppText>
          <AppText variant="subtitle" color="secondary" align="center">
            Pay in person, then report the payment.
          </AppText>
          <AppText variant="subtitle" color="secondary" align="center">
            Not confirmed yet · {creator} confirms when they receive your cash.
          </AppText>
        </View>
      ) : handedOff ? (
        <InfoPanel
          testID="upi-did-you-pay"
          title="Did you finish paying?"
          message={`VROAM can’t see your UPI app. If ${amount} went through to ${creator}, report it so they can confirm. If it didn’t, you can try again or pay in cash.`}
        />
      ) : (
        <View style={styles.copy} testID="pay-upi">
          <AppText variant="subtitle" color="secondary" align="center">
            Your UPI app shows the payee and amount before you pay. Check that it’s {creator} and{' '}
            {amount}.
          </AppText>
          <AppText variant="subtitle" color="secondary" align="center">
            Not confirmed yet · Report the payment after you pay. Returning from the UPI app doesn’t
            confirm the transfer.
          </AppText>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  amount: { gap: spacing.md },
  copy: { gap: spacing.lg },
  actions: { gap: spacing.md },
});
