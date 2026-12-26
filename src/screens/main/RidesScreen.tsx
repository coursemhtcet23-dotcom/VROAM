import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  Divider,
  EmptyState,
  ErrorState,
  InfoPanel,
  ListSkeleton,
  Screen,
  SkeletonArea,
  StatusPill,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import { formatExactRupees } from '../../features/rides/fares';
import {
  historyStatus,
  historyTarget,
  type HistoryCursor,
  type HistoryRide,
  type HistoryScope,
} from '../../features/rides/rideHistory';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { routeLine, seatsLine } from '../../features/rides/rideSummary';
import { paymentStatusCopy } from '../../features/rides/settlement';
import { usePagedList } from '../../features/rides/usePagedList';
import type { MainTabScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

const empty: Record<HistoryScope, { title: string; description: string }> = {
  active: {
    title: 'No rides under way',
    description: 'Rides you create or join appear here until they are completed.',
  },
  past: {
    title: 'No past rides',
    description: 'Completed and cancelled rides, and rides you left, appear here.',
  },
};

/**
 * Rides tab (no dedicated Figma frame): the signed-in user's rides as creator or rider, read
 * from the database. "Active" holds rides still under way where they hold a seat; "Past"
 * holds completed and cancelled rides and seats they left or lost. Amounts are exact and
 * match the fare split and settlement screens.
 */
export function RidesScreen({ navigation }: MainTabScreenProps<'Rides'>) {
  const [scope, setScope] = useState<HistoryScope>('active');

  const open = (ride: HistoryRide) => {
    const params = { rideId: ride.rideId };
    switch (historyTarget(ride)) {
      case 'Settlement':
        navigation.navigate('Settlement', params);
        return;
      case 'RidePayment':
        navigation.navigate('RidePayment', params);
        return;
      case 'JoinRequest':
        navigation.navigate('JoinRequest', params);
        return;
      case 'RideDetail':
        navigation.navigate('RideDetail', params);
        return;
    }
  };

  return (
    <Screen testID="rides-screen" edges={['top']}>
      <AppText variant="greeting" accessibilityRole="header" style={styles.title}>
        Rides
      </AppText>
      <ChoiceChipGroup label="Which rides">
        <ChoiceChip
          label="Active"
          selected={scope === 'active'}
          onPress={() => setScope('active')}
        />
        <ChoiceChip label="Past" selected={scope === 'past'} onPress={() => setScope('past')} />
      </ChoiceChipGroup>
      {/* Keyed by scope so switching starts a fresh list instead of showing the other one. */}
      <RideList key={scope} scope={scope} onOpen={open} />
    </Screen>
  );
}

const LIVE_MY_RIDES = {
  topics: { anyRide: true },
  keyOf: (ride: HistoryRide) => ride.rideId,
};

function RideList({ scope, onOpen }: { scope: HistoryScope; onOpen: (ride: HistoryRide) => void }) {
  const repository = useRidesRepository();
  const load = useCallback(
    (cursor: HistoryCursor | null) => repository.listMyRides(scope, cursor),
    [repository, scope],
  );
  // The person's rides update by themselves while the list is open (VROAM-25).
  const { state, retry, loadMore } = usePagedList(load, LIVE_MY_RIDES);

  if (state.status === 'loading') {
    return (
      <SkeletonArea label="Loading your rides…" testID={`rides-loading-${scope}`}>
        <ListSkeleton row="rideHistory" count={5} />
      </SkeletonArea>
    );
  }
  if (state.status === 'error') {
    return (
      <ErrorState
        status="Couldn’t load"
        title="Your rides didn’t load"
        description={state.error.message}
        onRetry={retry}
      />
    );
  }
  if (state.items.length === 0) {
    return <EmptyState testID={`rides-empty-${scope}`} {...empty[scope]} />;
  }
  return (
    <>
      <View testID={`rides-list-${scope}`}>
        {state.items.map((ride, index) => (
          <View key={ride.rideId}>
            {index > 0 ? <Divider /> : null}
            <RideRow ride={ride} onPress={() => onOpen(ride)} />
          </View>
        ))}
      </View>
      {state.notice ? (
        <InfoPanel tone="danger" live title="Couldn’t load more" message={state.notice.message} />
      ) : null}
      {state.nextCursor ? (
        <Button
          label="Load more"
          variant="secondary"
          loading={state.loadingMore}
          onPress={() => void loadMore()}
        />
      ) : null}
    </>
  );
}

function moneyLine(ride: HistoryRide): string | null {
  if (ride.role === 'creator') {
    if (ride.owedPaise === null || ride.collectedPaise === null) return null;
    return ride.owedPaise === 0
      ? 'Nobody owes you for this ride'
      : `Confirmed ${formatExactRupees(ride.collectedPaise)} of ${formatExactRupees(ride.owedPaise)} owed to you`;
  }
  if (ride.mySharePaise === null || ride.paymentStatus === null) return null;
  return `Your share ${formatExactRupees(ride.mySharePaise)} · ${paymentStatusCopy[ride.paymentStatus].label}`;
}

function RideRow({ ride, onPress }: { ride: HistoryRide; onPress: () => void }) {
  const status = historyStatus(ride);
  const route = routeLine(ride.origin, ride.destination);
  const when = formatDeparture(ride.departure);
  const who =
    ride.role === 'creator'
      ? `You created · ${seatsLine(ride.seatsLimit, ride.filledSeats)}`
      : `With ${ride.creatorName}`;
  const money = moneyLine(ride);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[route, when, status.label, who, money].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`ride-history-${ride.rideId}`}
    >
      <View style={styles.rowTop}>
        <AppText variant="routeTitle" style={styles.grow}>
          {route}
        </AppText>
        <StatusPill label={status.label} tone={status.tone} />
      </View>
      <AppText variant="caption" color="secondary">
        {when} · {who}
      </AppText>
      {money ? <AppText variant="captionMedium">{money}</AppText> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: spacing.md },
  row: { gap: spacing.xs, paddingVertical: spacing.xl, minHeight: 44 },
  pressed: { backgroundColor: colors.surfaceMuted },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  grow: { flex: 1 },
});
