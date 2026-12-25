import { useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  ConfirmationSheet,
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
import {
  copyUpiId,
  listUpiApps,
  openUpiApp,
  openUpiAppHome,
  type UpiApp,
} from '../../features/rides/upiHandoff';
import { useMyPayment } from '../../features/rides/useSettlement';
import { ManualUpiPayment, type UpiCopyState } from './ManualUpiPayment';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type Notice = { title: string; message: string };

/**
 * Pay your share (Figma 2:62 UPI, 2:66 cash). UPI opens an external UPI app with the creator
 * as payee and the exact amount, for the payer to check and approve there. Neither opening
 * nor returning from that app changes the payment: the rider reports it, and only the
 * creator can confirm it. Because some UPI apps decline payments opened by another app, the
 * rider can also copy the creator's UPI ID in one tap, which opens a UPI app at its home
 * screen, and pay from inside it (VROAM-20). The UPI ID is fetched through start_upi_payment
 * only when the rider opens a UPI app or taps that button, is kept in screen memory, and is
 * never stored or logged.
 */
export function PayShareScreen({ navigation, route }: RootStackScreenProps<'PayShare'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload } = useMyPayment(rideId);
  const { state: profileState } = useOnboarding();
  const [chosen, setChosen] = useState<PaymentMethod | null>(null);
  const [handedOff, setHandedOff] = useState(false);
  const [busy, setBusy] = useState<'upi' | 'copy' | 'report' | null>(null);
  const [upiId, setUpiId] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<UpiCopyState>(null);
  const [appChoices, setAppChoices] = useState<UpiApp[] | null>(null);
  const [confirmingReport, setConfirmingReport] = useState(false);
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

  const run = async (kind: 'upi' | 'copy' | 'report', action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setError(null);
    setNotice(null);
    await action();
    inFlight.current = false;
    setBusy(null);
  };

  /**
   * Asks the database for the UPI handoff (payee, amount). Like opening a UPI app, this marks
   * the payment pending ("Not paid") at most; it never reports or confirms it.
   */
  const startUpi = async () => {
    const handoff = await repository.startUpiPayment(rideId);
    if (!handoff.ok) {
      setError(handoff.error);
      if (handoff.error.kind === 'upiUnavailable') setChosen('cash');
      reload();
      return null;
    }
    setUpiId(handoff.data.payeeUpiId);
    return handoff.data;
  };

  /** Opens the app's home screen; it is sent nothing (no UPI ID, amount or link). */
  const openApp = (app: UpiApp) => {
    setAppChoices(null);
    if (openUpiAppHome(app.packageName)) {
      setHandedOff(true);
      return;
    }
    setNotice({
      title: `Couldn’t open ${app.label}`,
      message: 'Open your UPI app yourself, then paste the UPI ID.',
    });
  };

  /**
   * One tap: fetch the UPI ID (start_upi_payment, as for opening a UPI app), copy it, then
   * open the only UPI app installed or ask which one. If copying fails, nothing is opened and
   * the UPI ID is shown to type instead.
   */
  const copyAndOpen = () =>
    run('copy', async () => {
      const handoff = await startUpi();
      if (!handoff) return;
      const copied = await copyUpiId(handoff.payeeUpiId);
      setCopyState(copied ? 'copied' : 'failed');
      AccessibilityInfo.announceForAccessibility(copied ? 'UPI ID copied' : 'Couldn’t copy');
      if (!copied) return;
      const apps = listUpiApps();
      const [only] = apps;
      if (!only) {
        setNotice({
          title: 'No UPI app found',
          message: 'The UPI ID is copied. Install a UPI app to pay by UPI, or pay in cash instead.',
        });
        return;
      }
      if (apps.length === 1) openApp(only);
      else setAppChoices(apps);
    });

  const openUpi = () =>
    run('upi', async () => {
      const handoff = await startUpi();
      if (!handoff) return;
      const opened = await openUpiApp(handoff);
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
      setConfirmingReport(false);
      if (!result.ok) {
        setError(result.error);
        reload();
        return;
      }
      navigation.goBack();
    });

  /** Every report asks first; "Not yet" sends nothing. */
  const askToReport = () => {
    if (inFlight.current) return;
    setError(null);
    setConfirmingReport(true);
  };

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
        onPress={askToReport}
      />
    ) : (
      <View style={styles.actions}>
        {handedOff ? (
          <>
            <Button
              label="Report paid"
              loading={busy === 'report'}
              disabled={busy !== null}
              onPress={askToReport}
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
              onPress={askToReport}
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
      {payment ? (
        <ConfirmationSheet
          visible={confirmingReport}
          title={`Have you paid ${formatExactRupees(payment.amountPaise)} to ${payment.creatorName}?`}
          message="They’ll be asked to check that they received it."
          confirmLabel="Yes, I’ve paid"
          cancelLabel="Not yet"
          confirmVariant="success"
          busy={busy === 'report'}
          onConfirm={() => void report()}
          onCancel={() => setConfirmingReport(false)}
        />
      ) : null}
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
            <>
              <PayOptions
                payment={payment}
                method={method}
                handedOff={handedOff}
                onSelect={selectMethod}
              />
              {method === 'upi' && payment.payeeUpiAvailable ? (
                <ManualUpiPayment
                  creatorName={payment.creatorName}
                  amountPaise={payment.amountPaise}
                  upiId={upiId}
                  copyState={copyState}
                  busy={busy === 'copy'}
                  disabled={busy !== null}
                  onCopyAndOpen={() => void copyAndOpen()}
                  appChoices={appChoices}
                  onChooseApp={openApp}
                  onCloseApps={() => setAppChoices(null)}
                />
              ) : null}
            </>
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
          message={`VROAM can’t see your UPI app. If ${amount} went through to ${creator}, report it so they can confirm. If your UPI app declined the payment or showed a limit message, tap “Copy UPI ID and open UPI app” below and pay from inside the app. Or pay in cash.`}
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
