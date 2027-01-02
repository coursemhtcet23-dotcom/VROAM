import { useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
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
import type { HistoryCursor, PaymentHistoryItem } from '../../features/rides/rideHistory';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { routeLine } from '../../features/rides/rideSummary';
import { dueStatusCopy, methodLabel, paymentStatusCopy } from '../../features/rides/settlement';
import { usePagedList } from '../../features/rides/usePagedList';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

/**
 * Payment history (Profile → Payment History, Figma 2:82). Every fare share the user owes a
 * ride creator, or is owed as a creator, and every amount on an auto paid for as people get off,
 * with its exact amount and payment status from the
 * database: the same values as the settlement screens. VROAM holds no money; "Confirmed by
 * creator" is the creator's confirmation, not a verified transfer.
 */
export function PaymentHistoryScreen({ navigation }: RootStackScreenProps<'PaymentHistory'>) {
  const repository = useRidesRepository();
  const load = useCallback(
    (cursor: HistoryCursor | null) => repository.listPaymentHistory(cursor),
    [repository],
  );
  const { state, retry, loadMore } = usePagedList(load);

  const open = (item: PaymentHistoryItem) =>
    item.source === 'meter'
      ? navigation.navigate('MeterRide', { rideId: item.rideId })
      : item.direction === 'you_owe'
        ? navigation.navigate('RidePayment', { rideId: item.rideId })
        : navigation.navigate('PaymentReview', {
            rideId: item.rideId,
            fareShareId: item.fareShareId,
          });

  return (
    <Screen
      testID="payment-history-screen"
      header={<AppBar title="Payment history" onBack={navigation.goBack} />}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading payments…" testID="payment-history-loading">
          <ListSkeleton row="text" count={4} />
        </SkeletonArea>
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Payment history didn’t load"
          description={state.error.message}
          onRetry={retry}
        />
      ) : state.items.length === 0 ? (
        <EmptyState
          testID="payment-history-empty"
          title="No payments yet"
          description="Shares you owe ride creators, and shares riders owe you, appear here once a fare is entered."
        />
      ) : (
        <>
          <View testID="payment-history-list">
            {state.items.map((item, index) => (
              <View key={item.fareShareId}>
                {index > 0 ? <Divider /> : null}
                <PaymentRow item={item} onPress={() => open(item)} />
              </View>
            ))}
          </View>
          {state.notice ? (
            <InfoPanel
              tone="danger"
              live
              title="Couldn’t load more"
              message={state.notice.message}
            />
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
      )}
    </Screen>
  );
}

function PaymentRow({ item, onPress }: { item: PaymentHistoryItem; onPress: () => void }) {
  const copy = (item.source === 'meter' ? dueStatusCopy : paymentStatusCopy)[item.status];
  const amount = formatExactRupees(item.amountPaise);
  const who =
    item.direction === 'you_owe'
      ? `You owe ${item.counterpartyName}`
      : `${item.counterpartyName} owes you`;
  const details = [routeLine(item.origin, item.destination), formatDeparture(item.departure)];
  if (item.method) details.push(methodLabel(item.method));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${who} ${amount}, ${copy.label}. ${details.join(', ')}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`payment-history-${item.fareShareId}`}
    >
      <View style={styles.rowTop}>
        <AppText variant="subtitleStrong" style={styles.grow}>
          {who}
        </AppText>
        <AppText variant="label">{amount}</AppText>
      </View>
      <AppText variant="caption" color="secondary">
        {details.join(' · ')}
      </AppText>
      <StatusPill label={copy.label} tone={copy.tone} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.sm, paddingVertical: spacing.xl, minHeight: 44 },
  pressed: { backgroundColor: colors.surfaceMuted },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  grow: { flex: 1 },
});
