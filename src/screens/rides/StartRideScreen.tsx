import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ErrorState,
  InfoPanel,
  RideDetailSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import { isBeforeStart, startConfirmationCopy } from '../../features/rides/rideLifecycle';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useRideLobby } from '../../features/rides/useRideLobby';
import { backToLobby } from '../../navigation/rideNavigation';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

const ILLUSTRATION_SIZE = 120;

/**
 * Early-start confirmation (Figma 2:50). start_ride moves an open or full (locked) ride
 * straight to in_progress and sets started_at in one transaction; the remaining seats close
 * and waiting requests are closed. Counts shown here are the committed ones.
 */
export function StartRideScreen({ navigation, route }: RootStackScreenProps<'StartRide'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload, refresh } = useRideLobby(rideId);
  const [error, setError] = useState<RideError | null>(null);
  const [starting, setStarting] = useState(false);
  const inFlight = useRef(false);

  const start = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setStarting(true);
    setError(null);
    const result = await repository.startRide(rideId);
    inFlight.current = false;
    setStarting(false);
    if (result.ok) {
      backToLobby(navigation, rideId);
      // On an auto the ride screen is where everything happens; if this check fails, the
      // lobby leads there.
      const fare = await repository.getMeterRide(rideId);
      if (fare.ok && fare.data.flow === 'meter') navigation.navigate('MeterRide', { rideId });
      return;
    }
    setError(result.error);
    void refresh();
  };

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const startable = ride !== null && ride.viewerRole === 'creator' && isBeforeStart(ride.status);
  const copy = ride ? startConfirmationCopy(ride.seatsLimit, ride.filledSeats) : null;

  return (
    <Screen
      testID="start-ride-screen"
      header={<AppBar title={rideReference(rideId)} onBack={navigation.goBack} />}
      footer={
        <View style={styles.actions}>
          {startable ? (
            <Button
              label="Yes, Start Ride"
              variant="success"
              loading={starting}
              onPress={() => void start()}
            />
          ) : null}
          <Button
            label={startable ? 'Cancel' : 'Back to lobby'}
            variant="tertiary"
            onPress={navigation.goBack}
          />
        </View>
      }
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading ride…" testID="start-ride-loading">
          <RideDetailSkeleton summaryRows={0} />
        </SkeletonArea>
      ) : !state.ride.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="This ride didn’t load"
          description={state.ride.error.message}
          onRetry={state.ride.error.kind === 'notFound' ? undefined : reload}
        />
      ) : !startable || !copy ? (
        <InfoPanel
          tone="danger"
          title="This ride can’t be started"
          message="Only the creator can start a ride, and only before it has started, ended or been cancelled."
          testID="start-ride-unavailable"
        />
      ) : (
        <View style={styles.confirm}>
          <View
            style={styles.illustration}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            <Ionicons name="people" size={ILLUSTRATION_SIZE / 2} color={colors.primary} />
          </View>
          <AppText variant="title" accessibilityRole="header" style={styles.centered}>
            {copy.title}
          </AppText>
          <AppText variant="body" color="secondary" style={styles.centered}>
            {copy.description}
          </AppText>
        </View>
      )}
      {error ? (
        <InfoPanel tone="danger" live title="Ride not started" message={error.message} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
  confirm: { alignItems: 'center', gap: spacing.xl, paddingTop: spacing.section * 3 },
  illustration: {
    width: ILLUSTRATION_SIZE,
    height: ILLUSTRATION_SIZE,
    borderRadius: ILLUSTRATION_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  centered: { textAlign: 'center' },
});
