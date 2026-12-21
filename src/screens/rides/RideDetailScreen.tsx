import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ErrorState,
  InfoPanel,
  LoadingState,
  Screen,
  StatusPill,
  SummaryCard,
  TextField,
  type StatusTone,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import {
  REQUEST_LABEL_MAX,
  validateJoinLabels,
  type JoinLabelErrors,
  type MyJoinRequest,
} from '../../features/rides/joinRequests';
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
import { useRideAndRequest } from '../../features/rides/useRideAndRequest';
import { backToRides } from '../../navigation/rideNavigation';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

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

const seatCopy: Record<MyJoinRequest['status'], string> = {
  pending: 'Awaiting approval',
  accepted: 'Confirmed',
  rejected: 'Not reserved',
  cancelled: 'Not reserved',
};

/** A request still shapes this screen unless it was withdrawn (the user may request again). */
const activeRequest = (request: MyJoinRequest | null) =>
  request && request.status !== 'cancelled' ? request : null;

/**
 * Ride details (Figma 14:29), from a community feed, history or a deep link. get_ride only
 * returns the ride to its creator, accepted riders and active members of an audience
 * community. A member of an open ride with seats left can request to join from their own
 * pickup area; the request's outcome is read back from the database (JoinRequest screen).
 */
export function RideDetailScreen({ navigation, route }: RootStackScreenProps<'RideDetail'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const { state, reload, refresh } = useRideAndRequest(rideId);
  const [origin, setOrigin] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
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
  const myRequest =
    state.status === 'ready' && state.request.ok ? activeRequest(state.request.data) : null;
  const canRequest = Boolean(ride?.joinable) && !myRequest;
  // The pickup and drop-off start as the ride's own route until the user edits them.
  const pickup = origin ?? ride?.origin ?? '';
  const dropOff = destination ?? ride?.destination ?? '';

  const submit = async () => {
    if (!ride || inFlight.current) return;
    const errors = validateJoinLabels(pickup, dropOff);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    inFlight.current = true;
    setSubmitting(true);
    setSubmitError(null);
    const result = await repository.requestToJoin({
      requestKey,
      rideId: ride.id,
      origin: pickup.trim(),
      destination: dropOff.trim(),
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
    if (result.error.kind === 'joinLabels') {
      setFieldErrors({ destination: result.error.message });
      return;
    }
    setSubmitError(result.error);
    if (result.error.kind === 'notOpen' || result.error.kind === 'notFound') void refresh();
  };

  const footer = !ride ? undefined : ride.viewerRole === 'creator' ? (
    <Button
      label="Manage join requests"
      onPress={() => navigation.navigate('RideRequests', { rideId: ride.id })}
    />
  ) : canRequest ? (
    <View style={styles.actions}>
      <Button label="Request to join" onPress={() => void submit()} loading={submitting} />
      <Button label="Back to rides" variant="secondary" onPress={() => backToRides(navigation)} />
    </View>
  ) : myRequest && ride.viewerRole === 'community' ? (
    <View style={styles.actions}>
      <Button
        label="View your request"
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
        <LoadingState label="Loading ride…" />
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
          <SummaryCard
            title="Ride details"
            testID="ride-detail-summary"
            rows={detailRows(state.ride.data, myRequest)}
          />
          {canRequest ? (
            <View style={styles.form}>
              <TextField
                label="Your pickup area"
                value={pickup}
                onChangeText={(text) => {
                  setOrigin(text);
                  setFieldErrors((prev) => ({ ...prev, origin: undefined }));
                }}
                error={fieldErrors.origin}
                maxLength={REQUEST_LABEL_MAX}
                autoCapitalize="words"
              />
              <TextField
                label="Your drop-off"
                value={dropOff}
                onChangeText={(text) => {
                  setDestination(text);
                  setFieldErrors((prev) => ({ ...prev, destination: undefined }));
                }}
                error={fieldErrors.destination}
                maxLength={REQUEST_LABEL_MAX}
                autoCapitalize="words"
              />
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
          {!state.request.ok && state.ride.data.viewerRole === 'community' ? (
            <InfoPanel
              tone="danger"
              title="Couldn’t check your request"
              message={state.request.error.message}
            />
          ) : null}
          <RideGuidance ride={state.ride.data} request={myRequest} />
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

function detailRows(ride: RideDetail, request: MyJoinRequest | null) {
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
      ? [{ label: 'Your seat', value: request ? seatCopy[request.status] : 'Not reserved' }]
      : []),
  ];
}

function RideGuidance({ ride, request }: { ride: RideDetail; request: MyJoinRequest | null }) {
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
  if (request?.status === 'pending') {
    return (
      <InfoPanel
        title="Request sent"
        message="The host can accept or decline your request. Your seat isn’t reserved yet."
      />
    );
  }
  if (request?.status === 'rejected') {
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
});
