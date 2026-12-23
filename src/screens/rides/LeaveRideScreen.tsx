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
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference, seatsLine } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useRideAndRequest } from '../../features/rides/useRideAndRequest';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

/**
 * Rider's leave confirmation (Figma 14:53). leave_ride only lets an accepted rider leave
 * before the ride starts; it releases the seat (reopening a full ride) in the same
 * transaction. The next screen shows the persisted result.
 */
export function LeaveRideScreen({ navigation, route }: RootStackScreenProps<'LeaveRide'>) {
  const repository = useRidesRepository();
  const { state: profileState } = useOnboarding();
  const { rideId } = route.params;
  const { state, refresh } = useRideAndRequest(rideId);
  const [error, setError] = useState<RideError | null>(null);
  const [leaving, setLeaving] = useState(false);
  const inFlight = useRef(false);

  const leave = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLeaving(true);
    setError(null);
    const result = await repository.leaveRide(rideId);
    inFlight.current = false;
    setLeaving(false);
    if (result.ok) {
      navigation.replace('JoinRequest', { rideId });
      return;
    }
    setError(result.error);
    void refresh();
  };

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const seat = state.status === 'ready' && state.membership.ok ? state.membership.data : null;
  const riderName =
    profileState.status === 'ready' ? (profileState.snapshot.profile?.displayName ?? 'You') : 'You';

  return (
    <Screen
      testID="leave-ride-screen"
      header={<AppBar title={rideReference(rideId)} onBack={navigation.goBack} />}
      footer={
        <View style={styles.actions}>
          <Button
            label="Leave ride"
            variant="destructive"
            loading={leaving}
            onPress={() => void leave()}
          />
          <Button label="Keep my seat" variant="secondary" onPress={navigation.goBack} />
        </View>
      }
    >
      <StateMessage
        pill={{ label: 'Participant action' }}
        title="Leave this ride?"
        description="If you leave before the ride starts, your seat opens up for someone else. You won’t be included in the fare split."
      />
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your seat…" testID="leave-ride-loading">
          <RideDetailSkeleton heading={false} />
        </SkeletonArea>
      ) : (
        <SummaryCard
          title="Seat to release"
          rows={[
            { label: 'Rider', value: riderName },
            ...(seat ? [{ label: 'Pickup', value: seat.origin }] : []),
            ...(ride
              ? [
                  {
                    label: 'Capacity after',
                    value: seatsLine(ride.seatsLimit, Math.max(1, ride.filledSeats - 1)),
                  },
                ]
              : []),
          ]}
        />
      )}
      {error ? (
        <InfoPanel tone="danger" live title="Couldn’t leave this ride" message={error.message} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
});
