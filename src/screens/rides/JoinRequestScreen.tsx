import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  Button,
  EmptyState,
  ErrorState,
  InfoPanel,
  RideDetailSkeleton,
  Screen,
  SkeletonArea,
  StateMessage,
  SummaryCard,
  type StatusTone,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import type { MyJoinRequest } from '../../features/rides/joinRequests';
import {
  isBeforeStart,
  seatState,
  type MyRideMembership,
} from '../../features/rides/rideLifecycle';
import type { RideDetail } from '../../features/rides/ridesRepository';
import { rideReference, routeLine, seatsLeft, seatsLine } from '../../features/rides/rideSummary';
import { useRideAndRequest } from '../../features/rides/useRideAndRequest';
import { backToRideDetails, backToRides } from '../../navigation/rideNavigation';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type Navigation = RootStackScreenProps<'JoinRequest'>['navigation'];

interface Outcome {
  pill: { label: string; tone: StatusTone };
  title: string;
  description: string;
  card: { title: string; rows: { label: string; value: string }[] };
  panel?: { title: string; message: string };
  primary: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
  testID: string;
}

interface Persisted {
  ride: RideDetail | null;
  request: MyJoinRequest | null;
  membership: MyRideMembership | null;
}

const host = ({ ride, membership }: Persisted) =>
  ride?.creatorName ?? membership?.ride.creatorName ?? 'The host';

/** Route and departure from the ride, or from the caller's own seat or request if the ride
 * itself is no longer visible to them (for example after being removed). */
const rideRows = ({ ride, request, membership }: Persisted) => {
  const route = ride ?? membership?.ride ?? request;
  const departure = ride?.departure ?? membership?.ride.departure;
  return [
    { label: 'Route', value: route ? routeLine(route.origin, route.destination) : '—' },
    ...(departure ? [{ label: 'Departure', value: formatDeparture(departure) }] : []),
  ];
};

/**
 * Copy and actions for each persisted outcome (Figma 14:33, 14:41, 14:45, 14:49, 14:73,
 * 14:61 removed, 14:69 ride cancelled).
 */
function outcomeFor(
  navigation: Navigation,
  rideId: string,
  persisted: Persisted,
  full: boolean,
): Outcome | null {
  const { ride, request, membership } = persisted;
  const toRides = { label: 'Back to rides', onPress: () => backToRides(navigation) };
  const findAnother = { label: 'Find another ride', onPress: () => backToRides(navigation) };
  const toDetails = {
    label: 'Back to ride details',
    onPress: () => backToRideDetails(navigation, rideId),
  };

  // A request that was refused for capacity created nothing, so show 14:49 unless a request
  // exists in the database after all (for example accepted from an earlier attempt).
  if (full && (!request || request.status === 'cancelled' || request.status === 'rejected')) {
    return {
      testID: 'join-outcome-full',
      pill: {
        label: ride ? seatsLine(ride.seatsLimit, ride.filledSeats) : 'Ride full',
        tone: 'danger',
      },
      title: 'The ride filled up',
      description:
        'The last seat was taken before your request could go through. Your request wasn’t sent, and no seat was reserved.',
      card: { title: 'Ride you requested', rows: rideRows(persisted) },
      primary: findAnother,
      secondary: toDetails,
    };
  }
  const seat = seatState(ride?.status ?? null, request, membership);
  switch (seat) {
    case 'removed':
      return {
        testID: 'join-outcome-removed',
        pill: { label: 'Removed from ride', tone: 'danger' },
        title: 'You’re no longer on this ride',
        description:
          'The creator removed you before the ride started. Your seat was released, and you won’t be charged.',
        card: { title: 'Ride you were on', rows: rideRows(persisted) },
        primary: findAnother,
      };
    case 'rideCancelled':
      return {
        testID: 'join-outcome-ride-cancelled',
        pill: { label: 'Ride cancelled', tone: 'danger' },
        title: 'This ride won’t go ahead',
        description: `${host(persisted)} cancelled before departure. All seats and pending requests have been released. No payment is due.`,
        card: { title: 'Cancelled ride', rows: rideRows(persisted) },
        primary: findAnother,
      };
    case 'left':
      return {
        testID: 'join-outcome-left',
        pill: { label: 'Seat released', tone: 'brand' },
        title: 'You left this ride',
        description:
          'Your seat is open for someone else, and you won’t be included in the fare split. You can request again if seats are left.',
        card: { title: 'Ride you left', rows: rideRows(persisted) },
        primary: findAnother,
        secondary: toDetails,
      };
    case 'closed':
      return {
        testID: 'join-outcome-closed',
        pill: { label: 'Request closed', tone: 'brand' },
        title: 'This ride has started',
        description: `${host(persisted)} started the ride before your request was accepted. No seat was reserved and you don’t owe anything.`,
        card: { title: 'Ride you requested', rows: rideRows(persisted) },
        primary: findAnother,
      };
    case 'none':
      return null;
    case 'pending':
      if (!request) return null;
      return {
        testID: 'join-outcome-pending',
        pill: { label: 'Request pending', tone: 'brand' },
        title: 'Request sent',
        description: `${host(persisted)} can accept or decline your request. Your seat isn’t reserved yet.`,
        card: {
          title: 'Your request',
          rows: [
            { label: 'Pickup area', value: request.origin },
            { label: 'Destination', value: request.destination },
            { label: 'Seat', value: 'Awaiting approval' },
          ],
        },
        panel: {
          title: 'While you wait',
          message: 'You can withdraw the request any time before it’s accepted.',
        },
        primary: toRides,
        secondary: {
          label: 'Withdraw request',
          onPress: () => navigation.navigate('WithdrawRequest', { rideId, requestId: request.id }),
        },
      };
    case 'accepted': {
      const canLeave = ride !== null && ride.viewerRole === 'rider' && isBeforeStart(ride.status);
      const seats = ride
        ? ` There are ${ride.filledSeats} of ${ride.seatsLimit} seats filled, with ${seatsLeft(ride.seatsLimit, ride.filledSeats)} left.`
        : '';
      return {
        testID: 'join-outcome-accepted',
        pill: { label: 'Request accepted', tone: 'success' },
        title: 'Your seat is confirmed',
        description: `${host(persisted)} accepted your request.${seats}`,
        card: {
          title: 'Your pickup',
          rows: [
            { label: 'Area', value: membership?.origin ?? request?.origin ?? '—' },
            { label: 'Meet point', value: ride?.meetingPoint ?? 'Not set yet' },
            { label: 'Destination', value: membership?.destination ?? request?.destination ?? '—' },
          ],
        },
        panel: { title: 'Before departure', message: 'Phone and email are not shown to riders.' },
        primary: {
          label: 'View ride details',
          onPress: () => backToRideDetails(navigation, rideId),
        },
        secondary: canLeave
          ? { label: 'Leave ride', onPress: () => navigation.navigate('LeaveRide', { rideId }) }
          : undefined,
      };
    }
    case 'rejected':
      return {
        testID: 'join-outcome-declined',
        pill: { label: 'Request declined', tone: 'danger' },
        title: 'You weren’t added to this ride',
        description: `${host(persisted)} declined the request. No seat was reserved and you don’t owe anything.`,
        card: { title: 'Ride you requested', rows: rideRows(persisted) },
        primary: findAnother,
      };
    case 'withdrawn':
      return {
        testID: 'join-outcome-withdrawn',
        pill: { label: 'Request withdrawn', tone: 'brand' },
        title: 'You withdrew your request',
        description:
          'The creator can no longer accept it. You can request again if there are seats left.',
        card: { title: 'Ride you requested', rows: rideRows(persisted) },
        primary: toRides,
      };
  }
}

/**
 * The signed-in user's join request or seat on one ride, always as persisted: the request,
 * seat and ride are re-read whenever this screen is shown, so an acceptance, decline, removal
 * or cancellation made by the creator meanwhile is reflected, and nothing is shown
 * optimistically.
 */
export function JoinRequestScreen({ navigation, route }: RootStackScreenProps<'JoinRequest'>) {
  const { rideId, outcome } = route.params;
  const { state, reload } = useRideAndRequest(rideId);

  const goBack = () =>
    navigation.canGoBack() ? navigation.goBack() : backToRideDetails(navigation, rideId);

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const request = state.status === 'ready' && state.request.ok ? state.request.data : null;
  const membership = state.status === 'ready' && state.membership.ok ? state.membership.data : null;
  const loadError =
    state.status !== 'ready'
      ? null
      : !state.request.ok
        ? state.request.error
        : !state.membership.ok
          ? state.membership.error
          : null;
  const view =
    state.status === 'ready' && !loadError
      ? outcomeFor(navigation, rideId, { ride, request, membership }, outcome === 'full')
      : null;

  return (
    <Screen
      testID="join-request-screen"
      header={<AppBar title={rideReference(rideId)} onBack={goBack} />}
      footer={
        view ? (
          <View style={styles.actions}>
            <Button label={view.primary.label} onPress={view.primary.onPress} />
            {view.secondary ? (
              <Button
                label={view.secondary.label}
                variant="secondary"
                onPress={view.secondary.onPress}
              />
            ) : null}
          </View>
        ) : undefined
      }
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your request…" testID="join-request-loading">
          <RideDetailSkeleton />
        </SkeletonArea>
      ) : loadError ? (
        <ErrorState
          status="Couldn’t load"
          title="Your request didn’t load"
          description={loadError.message}
          onRetry={reload}
        />
      ) : !view ? (
        <EmptyState
          title="No request yet"
          description="You haven’t requested a seat on this ride."
          action={{
            label: 'Back to ride details',
            onPress: () => backToRideDetails(navigation, rideId),
          }}
        />
      ) : (
        <>
          <StateMessage
            testID={view.testID}
            pill={view.pill}
            title={view.title}
            description={view.description}
          />
          <SummaryCard title={view.card.title} rows={view.card.rows} />
          {view.panel ? <InfoPanel title={view.panel.title} message={view.panel.message} /> : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
});
