import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  Divider,
  ErrorState,
  InfoPanel,
  LoadingState,
  PaymentSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import {
  calculationLine,
  creatorShare,
  formatExactRupees,
  formatKm,
  formatRupees,
  owedToCreatorPaise,
  viewerShare,
  type FareShare,
  type FareSplit,
} from '../../features/rides/fares';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useRideFare } from '../../features/rides/useRideFare';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, radius, sizes, spacing } from '../../theme';

/**
 * Fare split summary (Figma 2:58). With a fare amount it is the creator's review (step 2 of 2):
 * the database's preview of the exact split, confirmed with one atomic, idempotent call.
 * Without one it shows the committed split to the creator and the riders who travelled.
 * Every amount shown comes from the database; nothing is recalculated here.
 */
export function FareSplitScreen({ navigation, route }: RootStackScreenProps<'FareSplit'>) {
  const repository = useRidesRepository();
  const { rideId, farePaise } = route.params;
  const reviewing = farePaise !== undefined;
  const { state, reload } = useRideFare(rideId, farePaise ?? null);
  const [confirmError, setConfirmError] = useState<RideError | null>(null);
  const [confirming, setConfirming] = useState(false);
  const inFlight = useRef(false);

  const split = state.status === 'ready' && state.split.ok ? state.split.data : null;
  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const loadError =
    state.status !== 'ready'
      ? null
      : !state.split.ok
        ? state.split.error
        : !state.ride.ok
          ? state.ride.error
          : null;

  const confirm = async () => {
    if (farePaise === undefined || inFlight.current) return;
    inFlight.current = true;
    setConfirming(true);
    setConfirmError(null);
    const result = await repository.finalizeRideFare(rideId, farePaise);
    inFlight.current = false;
    setConfirming(false);
    if (result.ok || result.error.kind === 'fareFinalized') {
      // Show what is now committed (also when an earlier attempt already stored it).
      navigation.replace('FareSplit', { rideId });
      return;
    }
    setConfirmError(result.error);
  };

  const viewer = split ? viewerShare(split) : undefined;
  const method = split?.splitMethod ?? ride?.splitMethod;
  const title = method === 'distance' ? 'Distance-based fare split' : 'Equal fare split';

  return (
    <Screen
      testID="fare-split-screen"
      header={
        <AppBar
          title={reviewing ? title : rideReference(rideId)}
          subtitle={reviewing ? 'After the ride · Step 2 of 2' : title}
          onBack={navigation.goBack}
        />
      }
      footer={
        reviewing && split ? (
          <Button label="Confirm fare split" loading={confirming} onPress={() => void confirm()} />
        ) : split && viewer?.isCreator ? (
          <Button
            label="Payment status"
            onPress={() => navigation.navigate('Settlement', { rideId })}
          />
        ) : split && viewer ? (
          <Button
            label="Your payment"
            onPress={() => navigation.navigate('RidePayment', { rideId })}
          />
        ) : undefined
      }
    >
      {state.status === 'loading' ? (
        // Working out a new split stays a spinner: it is a calculation, not content loading.
        reviewing ? (
          <LoadingState label="Working out the split…" />
        ) : (
          <SkeletonArea label="Loading fare split…" testID="fare-split-loading">
            <PaymentSkeleton rows={4} />
          </SkeletonArea>
        )
      ) : loadError ? (
        <SplitError
          error={loadError}
          reviewing={reviewing}
          onRetry={reload}
          onViewSplit={() => navigation.replace('FareSplit', { rideId })}
          onEditFare={navigation.goBack}
        />
      ) : !split ? (
        <InfoPanel
          testID="fare-not-entered"
          title="Fare not entered yet"
          message="The ride’s creator enters the fare they paid after the ride. Your share will appear here."
        />
      ) : (
        <SplitBreakdown split={split} />
      )}
      {confirmError ? (
        <InfoPanel
          tone="danger"
          live
          title="Fare split not confirmed"
          message={confirmError.message}
        />
      ) : null}
    </Screen>
  );
}

function SplitBreakdown({ split }: { split: FareSplit }) {
  const viewer = viewerShare(split);
  const creator = creatorShare(split);
  const people = split.shares.length;
  const basis =
    split.splitMethod === 'distance' && split.totalDistanceHundredths !== null
      ? `Each share uses the distance recorded for that rider. The ${people} distances add up to ${formatKm(split.totalDistanceHundredths)}.`
      : `The fare is divided equally among the ${people} ${people === 1 ? 'person' : 'people'} who travelled.`;
  const rounding = `Shares are worked out to the paisa and add up exactly to ${formatExactRupees(split.farePaise)}. Amounts are rounded to the nearest rupee here; each line shows the exact amount.`;
  const ownShare =
    viewer?.isCreator && creator
      ? `Your own ${formatRupees(creator.amountPaise)} share is not owed back to you.`
      : creator
        ? `${creator.name ?? 'The creator'}’s own share is part of the fare and isn’t collected from anyone.`
        : '';

  return (
    <>
      <View testID="fare-split-rows">
        {split.shares.map((share, index) => (
          <View key={share.memberId}>
            {index > 0 ? <Divider /> : null}
            <ShareRow split={split} share={share} />
          </View>
        ))}
      </View>
      <Divider />
      <View style={styles.explainer} accessible>
        <AppText variant="subtitleStrong">How we calculated the split</AppText>
        <AppText variant="caption" color="secondary">
          {basis} {rounding}
        </AppText>
        {ownShare ? (
          <AppText variant="caption" color="secondary">
            {ownShare}
          </AppText>
        ) : null}
        <AppText variant="micro" color="secondary">
          Calculation {split.calculationVersion}
        </AppText>
      </View>
      <View style={styles.totals}>
        <TotalRow testID="fare-total" label="Total cab fare" paise={split.farePaise} />
        <TotalRow
          testID="fare-owed-to-creator"
          label="Amount owed to creator"
          paise={owedToCreatorPaise(split)}
        />
        {viewer && !viewer.isCreator ? (
          <TotalRow testID="fare-your-share" label="Your share" paise={viewer.amountPaise} />
        ) : null}
      </View>
    </>
  );
}

function ShareRow({ split, share }: { split: FareSplit; share: FareShare }) {
  const shown = share.name ?? 'Another rider';
  const name = share.isViewer ? `${shown} (You)` : shown;
  const line = calculationLine(split, share);
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${name}${share.isCreator ? ', creator' : ''}: ${formatRupees(share.amountPaise)}. ${line}`}
      testID={`fare-share-${share.memberId}`}
    >
      <Avatar
        size={sizes.selectionAvatar}
        name={share.name ?? undefined}
        source={share.photoUrl ? { uri: share.photoUrl } : undefined}
      />
      <View style={styles.rowText}>
        <AppText variant="subtitleStrong">{name}</AppText>
        <AppText variant="caption" color="secondary">
          {line}
        </AppText>
      </View>
      <AppText variant="label">{formatRupees(share.amountPaise)}</AppText>
    </View>
  );
}

function TotalRow({ label, paise, testID }: { label: string; paise: number; testID: string }) {
  return (
    <View style={styles.totalRow} accessible testID={testID}>
      <AppText variant="lead" style={styles.totalLabel}>
        {label}
      </AppText>
      <AppText variant="title">{formatRupees(paise)}</AppText>
    </View>
  );
}

function SplitError({
  error,
  reviewing,
  onRetry,
  onViewSplit,
  onEditFare,
}: {
  error: RideError;
  reviewing: boolean;
  onRetry: () => void;
  onViewSplit: () => void;
  onEditFare: () => void;
}) {
  if (error.kind === 'fareFinalized') {
    return (
      <View style={styles.errorActions}>
        <InfoPanel title="Fare already confirmed" message={error.message} />
        <Button label="View fare split" variant="secondary" onPress={onViewSplit} />
      </View>
    );
  }
  if (error.kind === 'distanceMissing' || error.kind === 'fareAmount') {
    return (
      <View style={styles.errorActions}>
        <InfoPanel
          testID="fare-split-blocked"
          tone="danger"
          title={error.kind === 'distanceMissing' ? 'Distances are missing' : 'Check the fare'}
          message={error.message}
        />
        {reviewing ? (
          <Button label="Back to fare entry" variant="secondary" onPress={onEditFare} />
        ) : null}
      </View>
    );
  }
  if (error.kind === 'notFound') {
    return (
      <ErrorState
        status="Not available"
        title="This fare split isn’t available"
        description="Only the ride’s creator and the riders who travelled can see its fare split."
      />
    );
  }
  return (
    <ErrorState
      status="Couldn’t load"
      title={reviewing ? 'The split didn’t load' : 'The fare split didn’t load'}
      description={error.message}
      onRetry={onRetry}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.xl,
  },
  rowText: { flex: 1, gap: spacing.xxs },
  explainer: {
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
  },
  totals: { gap: spacing.lg },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  totalLabel: { flex: 1 },
  errorActions: { gap: spacing.lg },
});
