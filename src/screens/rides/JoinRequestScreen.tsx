import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  Button,
  EmptyState,
  ErrorState,
  InfoPanel,
  LoadingState,
  Screen,
  StateMessage,
  SummaryCard,
  type StatusTone,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import type { MyJoinRequest } from '../../features/rides/joinRequests';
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

const host = (ride: RideDetail | null) => ride?.creatorName ?? 'The host';

const requestedRideRows = (ride: RideDetail | null, request: MyJoinRequest | null) => [
  {
    label: 'Route',
    value: ride
      ? routeLine(ride.origin, ride.destination)
      : request
        ? routeLine(request.origin, request.destination)
        : '—',
  },
  ...(ride ? [{ label: 'Departure', value: formatDeparture(ride.departure) }] : []),
];

/** Copy and actions for each persisted outcome (Figma 14:33, 14:41, 14:45, 14:49, 14:73). */
function outcomeFor(
  navigation: Navigation,
  rideId: string,
  ride: RideDetail | null,
  request: MyJoinRequest | null,
  full: boolean,
): Outcome | null {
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
      card: { title: 'Ride you requested', rows: requestedRideRows(ride, request) },
      primary: findAnother,
      secondary: toDetails,
    };
  }
  if (!request) return null;

  switch (request.status) {
    case 'pending':
      return {
        testID: 'join-outcome-pending',
        pill: { label: 'Request pending', tone: 'brand' },
        title: 'Request sent',
        description: `${host(ride)} can accept or decline your request. Your seat isn’t reserved yet.`,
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
      const seats = ride
        ? ` There are ${ride.filledSeats} of ${ride.seatsLimit} seats filled, with ${seatsLeft(ride.seatsLimit, ride.filledSeats)} left.`
        : '';
      return {
        testID: 'join-outcome-accepted',
        pill: { label: 'Request accepted', tone: 'success' },
        title: 'Your seat is confirmed',
        description: `${host(ride)} accepted your request.${seats}`,
        card: {
          title: 'Your pickup',
          rows: [
            { label: 'Area', value: request.origin },
            { label: 'Meet point', value: ride?.meetingPoint ?? 'Not set yet' },
            { label: 'Destination', value: request.destination },
          ],
        },
        panel: { title: 'Before departure', message: 'Phone and email are not shown to riders.' },
        primary: {
          label: 'View ride details',
          onPress: () => backToRideDetails(navigation, rideId),
        },
      };
    }
    case 'rejected':
      return {
        testID: 'join-outcome-declined',
        pill: { label: 'Request declined', tone: 'danger' },
        title: 'You weren’t added to this ride',
        description: `${host(ride)} declined the request. No seat was reserved and you don’t owe anything.`,
        card: { title: 'Ride you requested', rows: requestedRideRows(ride, request) },
        primary: findAnother,
      };
    case 'cancelled':
      return {
        testID: 'join-outcome-withdrawn',
        pill: { label: 'Request withdrawn', tone: 'brand' },
        title: 'You withdrew your request',
        description:
          'The creator can no longer accept it. You can request again if there are seats left.',
        card: { title: 'Ride you requested', rows: requestedRideRows(ride, request) },
        primary: toRides,
      };
  }
}

/**
 * The signed-in user's join request on one ride, always as persisted: the request and ride
 * are re-read whenever this screen is shown, so an acceptance or decline made by the creator
 * meanwhile is reflected, and nothing is shown optimistically.
 */
export function JoinRequestScreen({ navigation, route }: RootStackScreenProps<'JoinRequest'>) {
  const { rideId, outcome } = route.params;
  const { state, reload } = useRideAndRequest(rideId);

  const goBack = () =>
    navigation.canGoBack() ? navigation.goBack() : backToRideDetails(navigation, rideId);

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const request = state.status === 'ready' && state.request.ok ? state.request.data : null;
  const view =
    state.status === 'ready' && state.request.ok
      ? outcomeFor(navigation, rideId, ride, request, outcome === 'full')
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
        <LoadingState label="Loading your request…" />
      ) : !state.request.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="Your request didn’t load"
          description={state.request.error.message}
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
