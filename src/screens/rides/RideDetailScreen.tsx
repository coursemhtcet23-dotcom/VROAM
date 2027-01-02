import { useIsFocused } from '@react-navigation/native';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ErrorState,
  InfoPanel,
  LocationsMap,
  PlaceField,
  RideDetailSkeleton,
  RiderPinList,
  RiderPinsSkeleton,
  Screen,
  SkeletonArea,
  StatusPill,
  SummaryCard,
  type StatusTone,
} from '../../components';
import type { RideLocations } from '../../features/location/locationRepository';
import { usePickLocation } from '../../features/location/pickLocation';
import { isAlmostSameSpot, type GeoPoint } from '../../features/location/places';
import {
  DROPOFF_SHARING_NOTICE,
  PICKUP_SHARING_NOTICE,
  ridePinModel,
} from '../../features/location/riderPins';
import { useRideLocations } from '../../features/location/useRideLocations';
import {
  useRiderLocations,
  type RiderLocationsState,
} from '../../features/location/useRiderLocations';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { hasContactDetails } from '../../features/onboarding/onboardingStage';
import { isFareEntered } from '../../features/rides/fares';
import { formatDeparture } from '../../features/rides/departureTime';
import { validateJoinPlaces, type JoinLabelErrors } from '../../features/rides/joinRequests';
import { seatState, type SeatState } from '../../features/rides/rideLifecycle';
import { newRequestKey } from '../../features/rides/requestKey';
import type { RideAvailability, RideDetail, RideError } from '../../features/rides/ridesRepository';
import {
  joinNames,
  rideReference,
  routeLine,
  seatsLine,
  splitMethodLabel,
  storedRideTypeLabel,
} from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useFareFlow } from '../../features/rides/useSettlement';
import { useRideAndRequest } from '../../features/rides/useRideAndRequest';
import { backToRides } from '../../navigation/rideNavigation';
import { BookCabEntry } from './BookCabSheet';
import { RideChatLink } from './RideChatLink';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

const availabilityCopy: Record<
  Exclude<RideAvailability, 'open'>,
  { pill: string; tone: StatusTone; reason: string }
> = {
  full: { pill: 'Full', tone: 'brand', reason: 'Every seat on this ride is taken.' },
  departed: { pill: 'Departed', tone: 'danger', reason: 'This ride has already left.' },
  // locked: every seat is taken and the ride hasn't started (Task 07).
  locked: { pill: 'Full', tone: 'brand', reason: 'Every seat on this ride is taken.' },
  in_progress: { pill: 'In progress', tone: 'brand', reason: 'This ride has already started.' },
  awaiting_settlement: {
    pill: 'Settling up',
    tone: 'brand',
    reason: 'This ride has finished and riders are settling the fare.',
  },
  completed: { pill: 'Completed', tone: 'success', reason: 'This ride is complete.' },
  cancelled: { pill: 'Cancelled', tone: 'danger', reason: 'The host cancelled this ride.' },
};

const seatCopy: Partial<Record<SeatState, string>> = {
  pending: 'Awaiting approval',
  accepted: 'Confirmed',
  removed: 'Removed by the host',
};

/** Seat states in which the user may (again) ask to join, if the ride is joinable. */
const canAskFrom: readonly SeatState[] = ['none', 'withdrawn', 'left'];
/** Seat states with a persisted outcome screen to open. */
const seatOutcomes: readonly SeatState[] = ['accepted', 'removed', 'rideCancelled', 'left'];

/**
 * Ride details (Figma 14:29), from a community feed, history or a deep link. get_ride only
 * returns the ride to its creator, accepted riders and active members of an audience
 * community. A member of an open ride with seats left can request to join from their own
 * pickup area; the request's outcome is read back from the database (JoinRequest screen).
 * The requester's own pickup and drop-off must be confirmed on the map (VROAM-23); the ride's
 * route is only a hint and its exact pins are never handed to a requester. A small map shows
 * the pins the database lets this viewer see.
 */
export function RideDetailScreen({ navigation, route }: RootStackScreenProps<'RideDetail'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload, refresh } = useRideAndRequest(rideId);
  const { state: onboarding } = useOnboarding();
  // Accounts set up before VROAM-25 may lack these; they're asked before requesting a seat.
  const needsContact = onboarding.status === 'ready' && !hasContactDetails(onboarding.snapshot);
  const askForContact = () => navigation.navigate('ContactDetails', { reason: 'request' });
  const [origin, setOrigin] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [pickupPoint, setPickupPoint] = useState<GeoPoint | null>(null);
  const [dropOffPoint, setDropOffPoint] = useState<GeoPoint | null>(null);
  const [fieldErrors, setFieldErrors] = useState<JoinLabelErrors>({});
  const [submitError, setSubmitError] = useState<RideError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // One key per submission: a retry after a lost response reuses it; a new request after
  // a definitive answer (for example after withdrawing) gets a new one.
  const [requestKey, setRequestKey] = useState(newRequestKey);
  const inFlight = useRef(false);

  const goBack = () =>
    navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Main', { screen: 'Home' });

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const { flow, error: flowError, reload: reloadFare } = useFareFlow(rideId, ride);
  const seat: SeatState =
    state.status === 'ready' && state.request.ok && state.membership.ok
      ? seatState(ride?.status ?? null, state.request.data, state.membership.data)
      : 'none';
  const canRequest =
    Boolean(ride?.joinable) &&
    state.status === 'ready' &&
    state.request.ok &&
    state.membership.ok &&
    canAskFrom.includes(seat);
  // The requester's own places, empty until confirmed on the map; the ride's route is a hint.
  const pickup = origin ?? '';
  const dropOff = destination ?? '';
  // Re-read pins whenever the ride, its seats or the viewer's place on it changes.
  const pinKey = `${ride?.viewerRole ?? ''}:${seat}:${ride?.status ?? ''}:${ride?.filledSeats ?? ''}`;
  const locations = useRideLocations(ride ? ride.id : null, pinKey);
  const focused = useIsFocused();
  const onRide = ride !== null && (ride.viewerRole !== 'community' || seat === 'pending');
  const riders = useRiderLocations(ride ? ride.id : null, pinKey, {
    active: focused && onRide,
    poll: ride !== null && pinsShared(ride.status),
  });
  const pickPickup = usePickLocation(({ name, point }) => {
    setOrigin(name);
    setPickupPoint(point);
    setFieldErrors((prev) => ({ ...prev, origin: undefined }));
  });
  const pickDropOff = usePickLocation(({ name, point }) => {
    setDestination(name);
    setDropOffPoint(point);
    setFieldErrors((prev) => ({ ...prev, destination: undefined }));
  });

  const submit = async () => {
    if (!ride || inFlight.current) return;
    if (needsContact) {
      // The chosen places stay on this screen while the details are added.
      askForContact();
      return;
    }
    const errors = validateJoinPlaces(pickup, dropOff, pickupPoint, dropOffPoint);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !pickupPoint || !dropOffPoint) return;
    inFlight.current = true;
    setSubmitting(true);
    setSubmitError(null);
    const result = await repository.requestToJoin({
      requestKey,
      rideId: ride.id,
      origin: pickup.trim(),
      destination: dropOff.trim(),
      originPoint: pickupPoint,
      destinationPoint: dropOffPoint,
      // The form and the picker show the sharing notices next to every pin, including that
      // the creator may copy the pins or open them in a cab app (VROAM-22).
      shareNoticeShown: true,
      cabNoticeShown: true,
    });
    inFlight.current = false;
    setSubmitting(false);
    if (result.ok) {
      setRequestKey(newRequestKey());
      navigation.navigate('JoinRequest', { rideId: ride.id });
      return;
    }
    if (result.error.kind === 'full') {
      setRequestKey(newRequestKey());
      navigation.navigate('JoinRequest', { rideId: ride.id, outcome: 'full' });
      return;
    }
    if (result.error.kind === 'declined') {
      navigation.navigate('JoinRequest', { rideId: ride.id });
      return;
    }
    if (result.error.kind === 'location') {
      // The database refused the pins: ask for both places again.
      setOrigin(null);
      setDestination(null);
      setPickupPoint(null);
      setDropOffPoint(null);
    }
    if (result.error.kind === 'contactMissing') {
      askForContact();
      return;
    }
    if (result.error.kind === 'joinLabels') {
      setFieldErrors({ destination: result.error.message });
      return;
    }
    setSubmitError(result.error);
    if (result.error.kind === 'notOpen' || result.error.kind === 'notFound') void refresh();
  };

  const riding = ride?.viewerRole === 'rider';
  const started = ride !== null && (ride.status === 'in_progress' || isFareEntered(ride.status));

  const footer = !ride ? undefined : riding && started && flow?.flow === 'meter' ? (
    <Button
      label={ride.status === 'in_progress' ? 'Ride in progress' : 'Fare and payments'}
      onPress={() => navigation.navigate('MeterRide', { rideId: ride.id })}
    />
  ) : riding && isFareEntered(ride.status) && !flow ? (
    flowError ? (
      <Button label="Load payment details again" variant="secondary" onPress={reloadFare} />
    ) : undefined
  ) : ride.viewerRole === 'creator' ? (
    <View style={styles.actions}>
      <Button
        label="Open ride lobby"
        onPress={() => navigation.navigate('RideLobby', { rideId: ride.id })}
      />
      <Button
        label="Manage join requests"
        variant="secondary"
        onPress={() => navigation.navigate('RideRequests', { rideId: ride.id })}
      />
    </View>
  ) : ride.viewerRole === 'rider' && isFareEntered(ride.status) ? (
    <View style={styles.actions}>
      <Button
        label="Your payment"
        onPress={() => navigation.navigate('RidePayment', { rideId: ride.id })}
      />
      <Button
        label="View fare split"
        variant="secondary"
        onPress={() => navigation.navigate('FareSplit', { rideId: ride.id })}
      />
    </View>
  ) : canRequest ? (
    <View style={styles.actions}>
      <Button label="Request to join" onPress={() => void submit()} loading={submitting} />
      <Button label="Back to rides" variant="secondary" onPress={() => backToRides(navigation)} />
    </View>
  ) : !canAskFrom.includes(seat) || seat === 'left' ? (
    <View style={styles.actions}>
      <Button
        label={seatOutcomes.includes(seat) ? 'View your seat' : 'View your request'}
        onPress={() => navigation.navigate('JoinRequest', { rideId: ride.id })}
      />
      <Button label="Back to rides" variant="secondary" onPress={() => backToRides(navigation)} />
    </View>
  ) : undefined;

  return (
    <Screen
      testID="ride-detail-screen"
      header={<AppBar title="Ride details" onBack={goBack} />}
      footer={footer}
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading ride…" testID="ride-detail-loading">
          <RideDetailSkeleton />
        </SkeletonArea>
      ) : !state.ride.ok ? (
        state.ride.error.kind === 'notFound' ? (
          <ErrorState
            status="Not available"
            title="This ride isn’t available"
            description="It doesn’t exist or isn’t shared with any community you’re an active member of."
          />
        ) : (
          <ErrorState
            status="Couldn’t load"
            title="This ride didn’t load"
            description={state.ride.error.message}
            onRetry={reload}
          />
        )
      ) : (
        <>
          <RideHeading ride={state.ride.data} />
          {state.ride.data.viewerRole !== 'community' ? (
            <RideChatLink
              rideId={state.ride.data.id}
              route={routeLine(state.ride.data.origin, state.ride.data.destination)}
              refreshKey={pinKey}
            />
          ) : null}
          <BookCabEntry
            ride={state.ride.data}
            onCabOpened={() => void repository.noteUberOpened(rideId)}
          />
          <SummaryCard
            title="Ride details"
            testID="ride-detail-summary"
            rows={detailRows(state.ride.data, seat)}
          />
          {state.ride.data.status === 'open' || state.ride.data.status === 'locked' ? (
            <AppText variant="micro" color="secondary" testID="fare-hint">
              In an auto, you pay for the part you travel. In an Uber, the fare is split equally.
            </AppText>
          ) : null}
          <RidePins
            ride={state.ride.data}
            locations={locations}
            riders={riders.state}
            onRetry={riders.retry}
            own={state.request.ok ? state.request.data : null}
          />
          {canRequest ? (
            <View style={styles.form}>
              {needsContact ? (
                <InfoPanel
                  testID="request-contact-needed"
                  title="Add your phone number and UPI ID"
                  message="They’re required to request a seat. You’ll be asked for them when you tap “Request to join”; your chosen places stay here."
                />
              ) : null}
              <AppText variant="micro" color="secondary" testID="route-hint">
                {`This ride goes from ${state.ride.data.origin} to ${state.ride.data.destination}. Choose your own pickup and drop-off on the map.`}
              </AppText>
              <PlaceField
                testID="pickup-field"
                label="Your pickup"
                name={pickupPoint ? pickup : null}
                placeholder="Choose your pickup"
                error={fieldErrors.origin}
                onPress={() =>
                  pickPickup({
                    title: 'Your pickup',
                    initial: pickupPoint ? { name: pickup, point: pickupPoint } : null,
                    near: dropOffPoint,
                    sharingNotice: PICKUP_SHARING_NOTICE,
                    other: dropOffPoint ? { label: 'your drop-off', point: dropOffPoint } : null,
                  })
                }
              />
              <AppText variant="micro" color="secondary" testID="pickup-sharing-notice">
                {PICKUP_SHARING_NOTICE}
              </AppText>
              <PlaceField
                testID="dropoff-field"
                label="Your drop-off"
                name={dropOffPoint ? dropOff : null}
                placeholder="Choose your drop-off"
                error={fieldErrors.destination}
                onPress={() =>
                  pickDropOff({
                    title: 'Your drop-off',
                    initial: dropOffPoint ? { name: dropOff, point: dropOffPoint } : null,
                    near: pickupPoint,
                    sharingNotice: DROPOFF_SHARING_NOTICE,
                    other: pickupPoint ? { label: 'your pickup', point: pickupPoint } : null,
                  })
                }
              />
              <AppText variant="micro" color="secondary" testID="dropoff-sharing-notice">
                {DROPOFF_SHARING_NOTICE}
              </AppText>
              {isAlmostSameSpot(pickupPoint, dropOffPoint) ? (
                <AppText
                  variant="micro"
                  color="primary"
                  testID="same-spot-warning"
                  accessibilityLiveRegion="polite"
                >
                  Your pickup and drop-off are almost the same spot. Check you chose the right
                  places.
                </AppText>
              ) : null}
            </View>
          ) : null}
          {submitError ? (
            <InfoPanel
              tone="danger"
              live
              title="Request not sent"
              message={submitError.message}
              testID="join-request-error"
            />
          ) : null}
          {state.ride.data.viewerRole !== 'creator' &&
          (!state.request.ok || !state.membership.ok) ? (
            <InfoPanel
              tone="danger"
              title="Couldn’t check your request"
              message={
                !state.request.ok
                  ? state.request.error.message
                  : !state.membership.ok
                    ? state.membership.error.message
                    : ''
              }
            />
          ) : null}
          <RideGuidance ride={state.ride.data} seat={seat} />
        </>
      )}
    </Screen>
  );
}

function RideHeading({ ride }: { ride: RideDetail }) {
  const pill =
    ride.availability === 'open'
      ? { label: seatsLine(ride.seatsLimit, ride.filledSeats), tone: 'brand' as const }
      : {
          label: availabilityCopy[ride.availability].pill,
          tone: availabilityCopy[ride.availability].tone,
        };
  const host =
    ride.viewerRole === 'creator'
      ? `Hosted by you · ${rideReference(ride.id)}`
      : `Hosted by ${ride.creatorName}`;
  return (
    <View style={styles.heading}>
      <StatusPill label={pill.label} tone={pill.tone} />
      <AppText variant="title" accessibilityRole="header">
        {routeLine(ride.origin, ride.destination)}
      </AppText>
      <AppText variant="body" color="secondary">
        {`${formatDeparture(ride.departure)} · ${storedRideTypeLabel(ride.rideType)} · ${host}`}
      </AppText>
    </View>
  );
}

/** Ride statuses in which other people's pins are shared (changelog 017). */
const pinsShared = (status: RideDetail['status']) =>
  status === 'open' || status === 'locked' || status === 'in_progress';

/**
 * The ride map and the people under it (VROAM-18): only pins the database returned, each
 * person listed by name and place names, with loading, empty and error states.
 */
function RidePins({
  ride,
  locations,
  riders,
  onRetry,
  own,
}: {
  ride: RideDetail;
  locations: RideLocations | null;
  riders: RiderLocationsState;
  onRetry: () => void;
  own: { origin: string; destination: string } | null;
}) {
  const model = ridePinModel(
    ride,
    locations,
    riders.status === 'ready' ? riders.riders : null,
    own,
  );
  const listed = new Set(model.rows.map((r) => r.key));
  const isCreator = ride.viewerRole === 'creator';
  return (
    <>
      {model.pins.length > 0 ? (
        <LocationsMap
          testID="ride-detail-map"
          pins={model.pins}
          // People in the list below are named there; the legend names the rest.
          legend={(pin) => !pin.key || !listed.has(pin.key.slice(pin.key.indexOf(':') + 1))}
        />
      ) : null}
      {riders.status === 'loading' ? (
        <SkeletonArea label="Loading riders’ pins…" testID="rider-pins-loading">
          <RiderPinsSkeleton />
        </SkeletonArea>
      ) : riders.status === 'error' ? (
        <View style={styles.pinsError}>
          <InfoPanel
            tone="danger"
            live
            title="Riders’ pins didn’t load"
            message={riders.error.message}
            testID="rider-pins-error"
          />
          <Button label="Try again" variant="secondary" onPress={onRetry} />
        </View>
      ) : riders.status === 'ready' && model.rows.length > 0 ? (
        <View style={styles.pinsList}>
          <AppText variant="section" accessibilityRole="header">
            {isCreator ? 'Riders and requests' : 'Riders'}
          </AppText>
          <RiderPinList rows={model.rows} showStatus={isCreator} testID="rider-pin-list" />
          {!pinsShared(ride.status) ? (
            <AppText variant="micro" color="secondary">
              Other people’s pins are hidden now that this ride has ended.
            </AppText>
          ) : null}
        </View>
      ) : riders.status === 'ready' && isCreator ? (
        <AppText variant="caption" color="secondary" testID="rider-pins-empty">
          No riders or requests yet. Their pickup and drop-off appear here.
        </AppText>
      ) : null}
    </>
  );
}

function detailRows(ride: RideDetail, seat: SeatState) {
  return [
    ...(ride.audienceNames.length > 0
      ? [
          {
            label: ride.audienceNames.length === 1 ? 'Community' : 'Communities',
            value: joinNames(ride.audienceNames),
          },
        ]
      : []),
    { label: 'Fare split', value: splitMethodLabel(ride.splitMethod) },
    ...(ride.meetingPoint ? [{ label: 'Meeting point', value: ride.meetingPoint }] : []),
    ...(ride.notes ? [{ label: 'Note', value: ride.notes }] : []),
    ...(ride.viewerRole === 'community'
      ? [{ label: 'Your seat', value: seatCopy[seat] ?? 'Not reserved' }]
      : []),
  ];
}

function RideGuidance({ ride, seat }: { ride: RideDetail; seat: SeatState }) {
  if (ride.viewerRole === 'creator') {
    return (
      <InfoPanel
        title="You’re hosting this ride"
        message="Members of the communities above can request to join. A request doesn’t reserve a seat until you accept it."
      />
    );
  }
  if (ride.viewerRole === 'rider') {
    return <InfoPanel title="You’re riding" message="You’ve been accepted on this ride." />;
  }
  if (seat === 'removed') {
    return (
      <InfoPanel
        tone="danger"
        title="Removed from this ride"
        message="The host removed you before the ride started, so you can’t request it again. You won’t be charged."
      />
    );
  }
  if (seat === 'pending') {
    return (
      <InfoPanel
        title="Request sent"
        message="The host can accept or decline your request. Your seat isn’t reserved yet."
      />
    );
  }
  if (seat === 'rejected') {
    return (
      <InfoPanel
        tone="danger"
        title="Request declined"
        message="The host declined your request, so you can’t request this ride again."
      />
    );
  }
  if (ride.availability !== 'open') {
    return (
      <InfoPanel
        tone="danger"
        title="Not taking new riders"
        message={availabilityCopy[ride.availability].reason}
        testID="ride-not-joinable"
      />
    );
  }
  return (
    <InfoPanel
      title="Before you request"
      message="Request a seat from your pickup area. You’ll see the exact meeting point after the creator accepts. Your phone and email aren’t shared."
    />
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing.lg },
  form: { gap: spacing.xl },
  actions: { gap: spacing.lg },
  pinsError: { gap: spacing.lg },
  pinsList: { gap: spacing.md },
});
