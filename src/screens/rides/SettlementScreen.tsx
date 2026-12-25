import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  Divider,
  ErrorState,
  InfoPanel,
  PaymentSkeleton,
  Screen,
  SkeletonArea,
  StatusPill,
} from '../../components';
import { formatExactRupees } from '../../features/rides/fares';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import {
  needsPayment,
  paymentStatusCopy,
  type Settlement,
  type SettlementPayment,
} from '../../features/rides/settlement';
import { useSettlement } from '../../features/rides/useSettlement';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, sizes, spacing } from '../../theme';

/**
 * The creator's payment status (Figma 2:70; all confirmed 2:74). Every total comes from the
 * database and is checked against the rows before it is shown. Only payments the creator
 * confirmed count as collected. The ride can be ended only once every rider's payment is
 * confirmed (interim rule, DECISION_LOG #3/#14). While riders still have to pay, the creator
 * can show a payment QR for them to scan (VROAM-20).
 */
export function SettlementScreen({ navigation, route }: RootStackScreenProps<'Settlement'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload } = useSettlement(rideId);
  const [endError, setEndError] = useState<RideError | null>(null);
  const [ending, setEnding] = useState(false);
  const inFlight = useRef(false);

  const settlement = state.status === 'ready' && state.result.ok ? state.result.data : null;
  const settling = settlement?.rideStatus === 'awaiting_settlement' && settlement.fareEntered;

  const endRide = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setEnding(true);
    setEndError(null);
    const result = await repository.completeRide(rideId);
    inFlight.current = false;
    setEnding(false);
    if (!result.ok) setEndError(result.error);
    reload();
  };

  const footer =
    !settlement || !settling ? undefined : (
      <View style={styles.actions}>
        {settlement.canComplete ? (
          <InfoPanel
            tone="success"
            testID="settlement-all-set"
            title="All set! You can now end the ride."
            message={
              settlement.payments.length === 0
                ? 'Nobody owes you anything for this ride.'
                : `You confirmed ${formatExactRupees(settlement.collectedPaise)} in rider reimbursements.`
            }
          />
        ) : null}
        <Button
          label="End Ride"
          disabled={!settlement.canComplete}
          loading={ending}
          onPress={() => void endRide()}
        />
        {!settlement.canComplete ? (
          <AppText variant="caption" color="secondary" align="center">
            End the ride once you’ve confirmed every rider’s payment.
          </AppText>
        ) : null}
      </View>
    );

  return (
    <Screen
      testID="settlement-screen"
      header={
        <AppBar
          title={rideReference(rideId)}
          subtitle={
            settlement?.canComplete && settling ? 'All payments confirmed' : 'Payment status'
          }
          onBack={navigation.goBack}
        />
      }
      footer={footer}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading payment status…" testID="settlement-loading">
          <PaymentSkeleton rows={4} />
        </SkeletonArea>
      ) : !state.result.ok ? (
        state.result.error.kind === 'notFound' ? (
          <ErrorState
            status="Not available"
            title="Payment status isn’t available"
            description="Only the ride’s creator can see who has paid."
          />
        ) : (
          <ErrorState
            status="Couldn’t load"
            title="Payment status didn’t load"
            description={state.result.error.message}
            onRetry={reload}
          />
        )
      ) : !settlement?.fareEntered ? (
        <InfoPanel
          testID="settlement-no-fare"
          title="Fare not entered yet"
          message="Enter the fare you paid after the ride. Riders can pay you once it’s split."
        />
      ) : (
        <Dashboard
          settlement={settlement}
          onOpen={(payment) =>
            navigation.navigate('PaymentReview', { rideId, fareShareId: payment.fareShareId })
          }
          onShowQr={() => navigation.navigate('PaymentQr', { rideId })}
        />
      )}
      {endError ? (
        <InfoPanel tone="danger" live title="Ride not ended" message={endError.message} />
      ) : null}
    </Screen>
  );
}

function Dashboard({
  settlement,
  onOpen,
  onShowQr,
}: {
  settlement: Settlement;
  onOpen: (payment: SettlementPayment) => void;
  onShowQr: () => void;
}) {
  const reported = settlement.payments.filter((p) => p.status === 'payer_reported');
  const someoneToPay =
    settlement.rideStatus === 'awaiting_settlement' &&
    settlement.payments.some((p) => needsPayment(p.status));
  return (
    <>
      {someoneToPay ? (
        <View style={styles.qrPrompt}>
          <Button
            label="Show payment QR"
            variant="secondary"
            accessibilityHint="Shows a UPI QR with each rider’s amount for them to scan"
            onPress={onShowQr}
            testID="settlement-show-qr"
          />
          <AppText variant="caption" color="secondary" align="center">
            Riders scan it with their UPI app to pay you.
          </AppText>
        </View>
      ) : null}
      {settlement.rideStatus === 'completed' ? (
        <InfoPanel
          tone="success"
          testID="settlement-completed"
          title="Ride completed"
          message="Every rider’s payment was confirmed and the ride has ended."
        />
      ) : null}
      <View style={styles.totals}>
        <TotalRow testID="settlement-fare" label="Total cab fare" paise={settlement.farePaise} />
        <TotalRow
          testID="settlement-owed"
          label="Amount owed to creator"
          paise={settlement.owedPaise}
        />
      </View>
      <Divider />
      <AppText variant="subtitle" color="secondary" accessibilityRole="header">
        Rider reimbursements
      </AppText>
      {settlement.payments.length === 0 ? (
        <AppText variant="body" color="secondary" testID="settlement-no-riders">
          Nobody else travelled, so nobody owes you anything.
        </AppText>
      ) : (
        <View>
          {settlement.payments.map((payment) => (
            <PaymentRow
              key={payment.fareShareId}
              payment={payment}
              onPress={() => onOpen(payment)}
            />
          ))}
        </View>
      )}
      <Divider />
      <View style={styles.progress}>
        <View style={styles.progressMain} accessible testID="settlement-collected">
          <AppText variant="caption" color="secondary">
            Confirmed by creator
          </AppText>
          <AppText variant="title">
            {formatExactRupees(settlement.collectedPaise)} /{' '}
            {formatExactRupees(settlement.owedPaise)}
          </AppText>
        </View>
        <View style={styles.progressSide} accessible testID="settlement-remaining">
          <AppText variant="caption" color="secondary" align="right">
            Not yet confirmed
          </AppText>
          <AppText
            variant="stat"
            align="right"
            color={settlement.remainingPaise > 0 ? 'danger' : 'success'}
          >
            {formatExactRupees(settlement.remainingPaise)}
          </AppText>
        </View>
      </View>
      {settlement.reportedPaise > 0 || settlement.disputedPaise > 0 ? (
        <View style={styles.breakdown}>
          {settlement.reportedPaise > 0 ? (
            <BreakdownRow
              testID="settlement-reported"
              label="Reported paid, waiting for you"
              paise={settlement.reportedPaise}
            />
          ) : null}
          {settlement.disputedPaise > 0 ? (
            <BreakdownRow
              testID="settlement-disputed"
              label="Marked not received"
              paise={settlement.disputedPaise}
            />
          ) : null}
        </View>
      ) : null}
      {reported.length > 0 ? (
        <AppText variant="caption" color="secondary">
          Confirm a payment only after checking that you received it. VROAM doesn’t verify
          transfers.
        </AppText>
      ) : null}
    </>
  );
}

function PaymentRow({ payment, onPress }: { payment: SettlementPayment; onPress: () => void }) {
  const copy = paymentStatusCopy[payment.status];
  const amount = formatExactRupees(payment.amountPaise);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${payment.riderName}, ${amount}, ${copy.label}`}
      accessibilityHint="Opens this payment"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`settlement-row-${payment.fareShareId}`}
    >
      <Avatar
        size={sizes.selectionAvatar}
        name={payment.riderName}
        source={payment.riderPhotoUrl ? { uri: payment.riderPhotoUrl } : undefined}
      />
      <AppText variant="subtitleStrong" style={styles.rowName} numberOfLines={1}>
        {payment.riderName}
      </AppText>
      <AppText variant="label">{amount}</AppText>
      <StatusPill label={copy.label} tone={copy.tone} />
    </Pressable>
  );
}

function TotalRow({ label, paise, testID }: { label: string; paise: number; testID: string }) {
  return (
    <View style={styles.totalRow} accessible testID={testID}>
      <AppText variant="lead" style={styles.grow}>
        {label}
      </AppText>
      <AppText variant="title">{formatExactRupees(paise)}</AppText>
    </View>
  );
}

function BreakdownRow({ label, paise, testID }: { label: string; paise: number; testID: string }) {
  return (
    <View style={styles.totalRow} accessible testID={testID}>
      <AppText variant="caption" color="secondary" style={styles.grow}>
        {label}
      </AppText>
      <AppText variant="subtitleStrong">{formatExactRupees(paise)}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.md },
  totals: { gap: spacing.section },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  grow: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: 44,
    paddingVertical: spacing.md,
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  rowName: { flex: 1 },
  progress: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.lg },
  progressMain: { flex: 1, gap: spacing.xs },
  progressSide: { gap: spacing.xs },
  breakdown: { gap: spacing.sm },
  qrPrompt: { gap: spacing.sm },
});
