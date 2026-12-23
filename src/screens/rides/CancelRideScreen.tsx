import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  Button,
  ErrorState,
  InfoPanel,
  RideDetailSkeleton,
  Screen,
  SkeletonArea,
  StateMessage,
  SummaryCard,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import { isBeforeStart } from '../../features/rides/rideLifecycle';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference, routeLine, seatsLine } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useRideLobby } from '../../features/rides/useRideLobby';
import { backToLobby } from '../../navigation/rideNavigation';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

/**
 * Creator's cancel confirmation (Figma 14:65). cancel_ride is allowed only while the ride is
 * open or full (locked); it cancels the ride, closes pending requests and notifies accepted
 * riders and pending requesters in one transaction. History is kept and nothing is charged.
 */
export function CancelRideScreen({ navigation, route }: RootStackScreenProps<'CancelRide'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload, refresh } = useRideLobby(rideId);
  const [error, setError] = useState<RideError | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const inFlight = useRef(false);

  const cancel = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setCancelling(true);
    setError(null);
    const result = await repository.cancelRide(rideId);
    inFlight.current = false;
    setCancelling(false);
    if (result.ok) {
      backToLobby(navigation, rideId);
      return;
    }
    setError(result.error);
    void refresh();
  };

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const cancellable = ride !== null && ride.viewerRole === 'creator' && isBeforeStart(ride.status);

  return (
    <Screen
      testID="cancel-ride-screen"
      header={<AppBar title={rideReference(rideId)} onBack={navigation.goBack} />}
      footer={
        <View style={styles.actions}>
          {cancellable ? (
            <Button
              label="Cancel ride"
              variant="destructive"
              loading={cancelling}
              onPress={() => void cancel()}
            />
          ) : null}
          <Button
            label={cancellable ? 'Keep ride' : 'Back to lobby'}
            variant="secondary"
            onPress={navigation.goBack}
          />
        </View>
      }
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading ride…" testID="cancel-ride-loading">
          <RideDetailSkeleton />
        </SkeletonArea>
      ) : !state.ride.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="This ride didn’t load"
          description={state.ride.error.message}
          onRetry={state.ride.error.kind === 'notFound' ? undefined : reload}
        />
      ) : !cancellable ? (
        <InfoPanel
          tone="danger"
          title="This ride can’t be cancelled"
          message="Only the creator can cancel a ride, and only before it starts."
          testID="cancel-ride-unavailable"
        />
      ) : (
        <>
          <StateMessage
            pill={{ label: 'Creator action' }}
            title="Cancel this ride?"
            description="This will remove the ride from the feed and notify accepted riders and people with pending requests. No fare will be collected."
          />
          <SummaryCard
            title="Ride to cancel"
            rows={[
              {
                label: 'Route',
                value: routeLine(state.ride.data.origin, state.ride.data.destination),
              },
              { label: 'Departure', value: formatDeparture(state.ride.data.departure) },
              {
                label: 'Capacity',
                value: seatsLine(state.ride.data.seatsLimit, state.ride.data.filledSeats),
              },
            ]}
          />
        </>
      )}
      {error ? (
        <InfoPanel tone="danger" live title="Ride not cancelled" message={error.message} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
});
