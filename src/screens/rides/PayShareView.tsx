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
import type { RideError, RideResult } from '../../features/rides/ridesRepository';
import {
  paymentStatusCopy,
  type PaymentMethod,
  type PaymentStatus,
  type UpiHandoff,
} from '../../features/rides/settlement';
import {
  copyUpiId,
  listUpiApps,
  openUpiAppHome,
  type UpiApp,
} from '../../features/rides/upiHandoff';
import type { LoadState } from '../../features/rides/useSettlement';
import { ManualUpiPayment, type UpiCopyState } from './ManualUpiPayment';
import { ScanQrPayment } from './ScanQrPayment';
import { spacing } from '../../theme';

type Notice = { title: string; message: string };

/** One amount to pay someone directly. */
export interface PayableShare {
  amountPaise: number;
  payeeName: string;
  /** The payee has a UPI ID that passes the format check. Never the ID itself. */
  upiAvailable: boolean;
  status: PaymentStatus;
  /** It can be paid and reported now. */
  payable: boolean;
  /** Shown when it can't. */
  notPayableMessage: string;
  /** Small print under everything. */
  footnote: string;
  /** Where the payee finds their QR, e.g. "open Payment status in VROAM". */
  qrPlace: string;
}

export interface PayShareViewProps {
  state: LoadState<PayableShare | null>;
  reload: () => void;
  onBack: () => void;
  /** Called after the payment was reported. */
  onReported: () => void;
  /** Gets the payee's UPI ID; never reports or confirms anything. */
  startUpiPayment: () => Promise<RideResult<UpiHandoff>>;
  reportPayment: (method: PaymentMethod) => Promise<RideResult<PaymentStatus>>;
}

/**
 * Pay your share (Figma 2:62 UPI, 2:66 cash). UPI has two ways, both started by the rider
 * inside their own UPI app (VROAM-20), because some UPI apps, like Google Pay, decline
 * payments opened from another app with a `upi://pay` link, so VROAM no longer does that:
 *   1. scan the payee's payment QR, shown on the payee's phone (PaymentQrScreen);
 *   2. copy the payee's UPI ID in one tap, which opens a UPI app at its home screen, and
 *      pay from inside it.
 * Nothing the rider does in a UPI app changes the payment: the rider reports it, and only the
 * payee can confirm it. The payee is the ride's creator (PayShareScreen) or, on an auto paid
 * for as people get off, whoever pays the driver (MeterPayScreen). The UPI ID is fetched only
 * when the rider taps the copy button, is kept in screen memory, and is never stored or logged.
 */
export function PayShareView({
  state,
  reload,
  onBack,
  onReported,
  startUpiPayment,
  reportPayment,
}: PayShareViewProps) {
  const { state: profileState } = useOnboarding();
  const [chosen, setChosen] = useState<PaymentMethod | null>(null);
  const [handedOff, setHandedOff] = useState(false);
  const [busy, setBusy] = useState<'copy' | 'report' | null>(null);
  const [upiId, setUpiId] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<UpiCopyState>(null);
  const [appChoices, setAppChoices] = useState<UpiApp[] | null>(null);
  const [confirmingReport, setConfirmingReport] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<RideError | null>(null);
  const inFlight = useRef(false);

  const payment = state.status === 'ready' && state.result.ok ? state.result.data : null;
  const upiAvailable = payment?.upiAvailable ?? false;
  const method: PaymentMethod = chosen ?? (upiAvailable ? 'upi' : 'cash');
  const payable = payment?.payable ?? false;
  const name =
    profileState.status === 'ready' ? (profileState.snapshot.profile?.displayName ?? null) : null;

  const run = async (kind: 'copy' | 'report', action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setError(null);
    setNotice(null);
    await action();
    inFlight.current = false;
    setBusy(null);
  };

  /** Asks the database for the payee's UPI ID. This never reports or confirms the payment. */
  const startUpi = async () => {
    const handoff = await startUpiPayment();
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
   * One tap: fetch the UPI ID, copy it, then open the only UPI app
   * installed or ask which one. If copying fails, nothing is opened and the UPI ID is shown to
   * type instead.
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

  const report = () =>
    run('report', async () => {
      const result = await reportPayment(method);
      setConfirmingReport(false);
      if (!result.ok) {
        setError(result.error);
        reload();
        return;
      }
      onReported();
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
      <Button
        label="Report paid"
        loading={busy === 'report'}
        disabled={busy !== null}
        accessibilityHint={`Use this after you paid ${payment.payeeName} by UPI`}
        onPress={askToReport}
      />
    );

  return (
    <Screen
      testID="pay-share-screen"
      header={<AppBar title={name ? `${name} · Ride payment` : 'Ride payment'} onBack={onBack} />}
      footer={footer}
    >
      {payment ? (
        <ConfirmationSheet
          visible={confirmingReport}
          title={`Have you paid ${formatExactRupees(payment.amountPaise)} to ${payment.payeeName}?`}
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
              Your share, payable to {payment.payeeName}
            </AppText>
          </View>
          <Divider />
          {!payable ? (
            <InfoPanel
              testID="pay-not-needed"
              title={paymentStatusCopy[payment.status].label}
              message={payment.notPayableMessage}
            />
          ) : (
            <>
              <PayOptions
                payment={payment}
                method={method}
                handedOff={handedOff}
                onSelect={selectMethod}
              />
              {method === 'upi' && payment.upiAvailable ? (
                <ScanQrPayment
                  creatorName={payment.payeeName}
                  amountPaise={payment.amountPaise}
                  qrPlace={payment.qrPlace}
                />
              ) : null}
              {method === 'upi' && payment.upiAvailable ? (
                <ManualUpiPayment
                  creatorName={payment.payeeName}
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
            {payment.footnote}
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
  payment: PayableShare;
  method: PaymentMethod;
  handedOff: boolean;
  onSelect: (method: PaymentMethod) => void;
}) {
  const payee = payment.payeeName;
  const amount = formatExactRupees(payment.amountPaise);
  return (
    <>
      <ChoiceChipGroup label="Payment method">
        <ChoiceChip
          label="UPI"
          selected={method === 'upi'}
          disabled={!payment.upiAvailable}
          accessibilityHint={payment.upiAvailable ? undefined : `${payee} hasn’t added a UPI ID`}
          onPress={() => onSelect('upi')}
        />
        <ChoiceChip label="Cash" selected={method === 'cash'} onPress={() => onSelect('cash')} />
      </ChoiceChipGroup>
      {!payment.upiAvailable ? (
        <InfoPanel
          testID="upi-not-available"
          title="UPI isn’t available"
          message={`${payee} hasn’t added a UPI ID VROAM can use. Pay in cash instead.`}
        />
      ) : null}
      {method === 'cash' ? (
        <View style={styles.copy} testID="pay-cash">
          <AppText variant="section" align="center">
            Pay cash to {payee}
          </AppText>
          <AppText variant="subtitle" color="secondary" align="center">
            Pay in person, then report the payment.
          </AppText>
          <AppText variant="subtitle" color="secondary" align="center">
            Not confirmed yet · {payee} confirms when they receive your cash.
          </AppText>
        </View>
      ) : handedOff ? (
        <InfoPanel
          testID="upi-did-you-pay"
          title="Did you finish paying?"
          message={`VROAM can’t see your UPI app. If ${amount} went through to ${payee}, tap “Report paid” so they can confirm. If it didn’t, scan ${payee}’s payment QR, try again, or pay in cash.`}
        />
      ) : (
        <View style={styles.copy} testID="pay-upi">
          <AppText variant="subtitle" color="secondary" align="center">
            Pay {amount} to {payee} from your UPI app, then tap “Report paid”. VROAM can’t see UPI
            payments, so {payee} confirms when they receive it.
          </AppText>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  amount: { gap: spacing.md },
  copy: { gap: spacing.lg },
});
