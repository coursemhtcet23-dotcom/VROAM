import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  ErrorState,
  InfoPanel,
  LoadingState,
  Screen,
  StatusPill,
  SummaryCard,
  type StatusTone,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import type { RideAvailability, RideDetail, RideError } from '../../features/rides/ridesRepository';
import {
  capacityLine,
  fareSplitLine,
  joinNames,
  rideReference,
  routeLine,
  seatsLeft,
} from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import type { RootStackScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; error: RideError }
  | { status: 'ready'; ride: RideDetail };

const availabilityCopy: Record<
  Exclude<RideAvailability, 'open'>,
  { pill: string; tone: StatusTone; reason: string }
> = {
  full: { pill: 'Full', tone: 'brand', reason: 'Every seat on this ride is taken.' },
  departed: { pill: 'Departed', tone: 'danger', reason: 'This ride has already left.' },
  locked: {
    pill: 'Locked',
    tone: 'brand',
    reason: 'The host has locked this ride, so it isn’t taking new riders.',
  },
  in_progress: { pill: 'In progress', tone: 'brand', reason: 'This ride has already started.' },
  awaiting_settlement: {
    pill: 'Settling up',
    tone: 'brand',
    reason: 'This ride has finished and riders are settling the fare.',
  },
  completed: { pill: 'Completed', tone: 'success', reason: 'This ride is complete.' },
  cancelled: { pill: 'Cancelled', tone: 'danger', reason: 'The host cancelled this ride.' },
};

function statusFor(ride: RideDetail): { pill: string; tone: StatusTone } {
  if (ride.availability === 'open') {
    const left = seatsLeft(ride.seatsLimit, ride.filledSeats);
    return { pill: `Open · ${left} ${left === 1 ? 'seat' : 'seats'} left`, tone: 'success' };
  }
  return availabilityCopy[ride.availability];
}

/**
 * One ride, opened from a community feed, history or a deep link. get_ride only returns it
 * to the creator, accepted riders and active members of an audience community, and says
 * whether it can take new riders; full, departed, locked and cancelled rides are shown as
 * not joinable. The meeting point is only present for the creator and accepted riders.
 */
export function RideDetailScreen({ navigation, route }: RootStackScreenProps<'RideDetail'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const requestId = useRef(0);

  const fetchRide = useCallback(async () => {
    const current = ++requestId.current;
    const result = await repository.getRide(rideId);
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

  const goBack = () =>
    navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Main', { screen: 'Home' });

  const ride = state.status === 'ready' ? state.ride : null;
  const footer = ride?.joinable ? (
    <Button
      label="Request to join"
      onPress={() => navigation.navigate('ComingSoon', { feature: 'joinRequests' })}
    />
  ) : undefined;

  return (
    <Screen
      testID="ride-detail-screen"
      header={<AppBar title="Ride details" onBack={goBack} />}
      footer={footer}
    >
      {state.status === 'loading' ? (
        <LoadingState label="Loading ride…" />
      ) : state.status === 'error' ? (
        state.error.kind === 'notFound' ? (
          <ErrorState
            status="Not available"
            title="This ride isn’t available"
            description="It doesn’t exist or isn’t shared with any community you’re an active member of."
          />
        ) : (
          <ErrorState
            status="Couldn’t load"
            title="This ride didn’t load"
            description={state.error.message}
            onRetry={retry}
          />
        )
      ) : (
        <RideDetailBody ride={state.ride} />
      )}
    </Screen>
  );
}

function RideDetailBody({ ride }: { ride: RideDetail }) {
  const status = statusFor(ride);
  const rows = [
    { label: 'Route', value: routeLine(ride.origin, ride.destination) },
    { label: 'Departure', value: formatDeparture(ride.departure) },
    { label: 'Fare split', value: fareSplitLine(ride.splitMethod, ride.rideType) },
    { label: 'Capacity', value: capacityLine(ride.seatsLimit, ride.filledSeats) },
    ...(ride.meetingPoint ? [{ label: 'Meeting point', value: ride.meetingPoint }] : []),
    ...(ride.notes ? [{ label: 'Note', value: ride.notes }] : []),
  ];

  return (
    <>
      <View style={styles.heading}>
        <StatusPill label={status.pill} tone={status.tone} />
        <AppText variant="title" accessibilityRole="header">
          {routeLine(ride.origin, ride.destination)}
        </AppText>
        <View style={styles.host}>
          <Avatar
            size={sizes.hostAvatar}
            source={ride.creatorPhotoUrl ? { uri: ride.creatorPhotoUrl } : undefined}
            name={ride.creatorName}
          />
          <AppText variant="caption" color="secondary" style={styles.hostName}>
            {ride.viewerRole === 'creator'
              ? `Hosted by you · ${rideReference(ride.id)}`
              : `Hosted by ${ride.creatorName}`}
          </AppText>
        </View>
      </View>
      <SummaryCard title="Ride" rows={rows} testID="ride-detail-summary" />
      {ride.audienceNames.length > 0 ? (
        <InfoPanel title="Shared with" message={`Members of ${joinNames(ride.audienceNames)}.`} />
      ) : null}
      {ride.availability !== 'open' ? (
        <InfoPanel
          tone="danger"
          title="Not taking new riders"
          message={availabilityCopy[ride.availability].reason}
          testID="ride-not-joinable"
        />
      ) : ride.viewerRole === 'creator' ? (
        <InfoPanel
          title="You’re hosting this ride"
          message="Members of the communities above can request to join. A request doesn’t reserve a seat until you accept it."
        />
      ) : ride.viewerRole === 'rider' ? (
        <InfoPanel title="You’re riding" message="You’ve been accepted on this ride." />
      ) : (
        <InfoPanel
          title="Meeting point"
          message="The host shares the exact meeting point with accepted riders. Phone and email aren’t shown."
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing.lg },
  host: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  hostName: { flex: 1 },
});
