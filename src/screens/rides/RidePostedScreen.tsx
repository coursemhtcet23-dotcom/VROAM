import { useCallback, useEffect, useRef, useState } from 'react';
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
import type { MyRide, RideError } from '../../features/rides/ridesRepository';
import { joinNames, rideReference, routeLine, seatsLine } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type LoadState =
  { status: 'loading' } | { status: 'error'; error: RideError } | { status: 'ready'; ride: MyRide };

/**
 * Posted (Figma 14:25). Shown only after create_ride committed; the summary is read back
 * from the database, so it reflects what was actually saved (including after a retry).
 */
export function RidePostedScreen({ navigation, route }: RootStackScreenProps<'RidePosted'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const requestId = useRef(0);

  const fetchRide = useCallback(async () => {
    const current = ++requestId.current;
    const result = await repository.getMyRide(rideId);
    if (current !== requestId.current) return;
    setState(
      result.ok ? { status: 'ready', ride: result.data } : { status: 'error', error: result.error },
    );
  }, [repository, rideId]);

  useEffect(() => {
    void fetchRide();
  }, [fetchRide]);

  const retry = () => {
    setState({ status: 'loading' });
    void fetchRide();
  };

  return (
    <Screen
      testID="ride-posted-screen"
      header={<AppBar title="Create ride" onBack={navigation.goBack} />}
      footer={
        <View style={styles.actions}>
          <Button
            label="Manage join requests"
            onPress={() => navigation.navigate('RideRequests', { rideId })}
          />
          <Button
            label="Back to rides"
            variant="secondary"
            onPress={() => navigation.navigate('Main', { screen: 'Rides' })}
          />
        </View>
      }
    >
      <StateMessage
        pill={{ label: 'Posted', tone: 'success' }}
        title="Your ride is live"
        description="Riders in the selected communities can request to join. A request doesn’t reserve a seat until you accept it."
      />
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your ride…" testID="ride-posted-loading">
          <RideDetailSkeleton heading={false} />
        </SkeletonArea>
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Your ride was posted, but its details didn’t load"
          description={state.error.message}
          onRetry={retry}
        />
      ) : (
        <>
          <SummaryCard
            title={rideReference(state.ride.id)}
            testID="posted-ride-summary"
            rows={[
              { label: 'Route', value: routeLine(state.ride.origin, state.ride.destination) },
              { label: 'Departure', value: formatDeparture(state.ride.departure) },
              { label: 'Meeting point', value: state.ride.meetingPoint ?? 'Not set' },
              {
                label: 'Capacity',
                value: seatsLine(state.ride.seatsLimit, state.ride.filledSeats),
              },
            ]}
          />
          <InfoPanel
            title="Who can see this ride"
            message={`Members of ${joinNames(state.ride.audienceNames)}.`}
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
});
