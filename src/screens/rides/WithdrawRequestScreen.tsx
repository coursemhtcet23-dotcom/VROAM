import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  Button,
  InfoPanel,
  RideDetailSkeleton,
  Screen,
  SkeletonArea,
  StateMessage,
  SummaryCard,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference, routeLine } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useRideAndRequest } from '../../features/rides/useRideAndRequest';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

/**
 * Withdraw confirmation (Figma 14:37). Only the requester's own pending request can be
 * withdrawn (enforced by withdraw_join_request); the next screen shows the persisted result,
 * including when the creator decided first.
 */
export function WithdrawRequestScreen({
  navigation,
  route,
}: RootStackScreenProps<'WithdrawRequest'>) {
  const repository = useRidesRepository();
  const { rideId, requestId } = route.params;
  const { state } = useRideAndRequest(rideId);
  const [error, setError] = useState<RideError | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const inFlight = useRef(false);

  const withdraw = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setWithdrawing(true);
    setError(null);
    const result = await repository.withdrawJoinRequest(requestId);
    inFlight.current = false;
    setWithdrawing(false);
    // Withdrawn, or already decided by the creator: either way show what was persisted.
    if (result.ok || result.error.kind === 'alreadyDecided') {
      navigation.replace('JoinRequest', { rideId });
      return;
    }
    setError(result.error);
  };

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const request = state.status === 'ready' && state.request.ok ? state.request.data : null;
  const host = ride?.creatorName ?? 'The host';

  return (
    <Screen
      testID="withdraw-request-screen"
      header={<AppBar title={rideReference(rideId)} onBack={navigation.goBack} />}
      footer={
        <View style={styles.actions}>
          <Button
            label="Withdraw request"
            variant="destructive"
            loading={withdrawing}
            onPress={() => void withdraw()}
          />
          <Button label="Keep request" variant="secondary" onPress={navigation.goBack} />
        </View>
      }
    >
      <StateMessage
        pill={{ label: 'Request pending' }}
        title="Withdraw your request?"
        description={`${host} won’t be able to accept it after you withdraw. You don’t have a reserved seat and won’t be charged.`}
      />
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your request…" testID="withdraw-request-loading">
          <RideDetailSkeleton heading={false} />
        </SkeletonArea>
      ) : (
        <SummaryCard
          title="Request to withdraw"
          rows={[
            {
              label: 'Route',
              value: ride
                ? routeLine(ride.origin, ride.destination)
                : request
                  ? routeLine(request.origin, request.destination)
                  : '—',
            },
            ...(ride ? [{ label: 'Departure', value: formatDeparture(ride.departure) }] : []),
          ]}
        />
      )}
      {error ? (
        <InfoPanel tone="danger" live title="Request not withdrawn" message={error.message} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
});
