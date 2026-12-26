import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { Fragment, useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Divider,
  EmptyState,
  ErrorState,
  InfoPanel,
  ListSkeleton,
  PinPreviewSheet,
  RequestCard,
  Screen,
  SkeletonArea,
  StatusPill,
  type StatusTone,
} from '../../components';
import { useLiveRefresh } from '../../features/live/LiveProvider';
import type { RiderLocation } from '../../features/location/locationRepository';
import { useRiderLocations } from '../../features/location/useRiderLocations';
import type { JoinRequestStatus, RideRequest } from '../../features/rides/joinRequests';
import { isPassingFailure } from '../../features/rides/liveReload';
import { isBeforeStart } from '../../features/rides/rideLifecycle';
import type { RideDetail, RideError, RideResult } from '../../features/rides/ridesRepository';
import { rideReference, routeLine, seatsLine } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; ride: RideResult<RideDetail>; requests: RideResult<RideRequest[]> };

const decidedCopy: Record<
  Exclude<JoinRequestStatus, 'pending'>,
  { label: string; tone: StatusTone }
> = {
  accepted: { label: 'Accepted', tone: 'success' },
  rejected: { label: 'Declined', tone: 'danger' },
  cancelled: { label: 'Withdrawn', tone: 'brand' },
};

/** Requests start_ride/cancel_ride closed are stored as cancelled too; label them by the ride. */
const closedCopy = { label: 'Closed', tone: 'brand' as const };

type DecidedRequest = RideRequest & { status: Exclude<JoinRequestStatus, 'pending'> };
const isDecided = (request: RideRequest): request is DecidedRequest => request.status !== 'pending';

/** Outcome messages for decisions the database refused; the list is re-read afterwards. */
const refusalTitles: Partial<Record<RideError['kind'], string>> = {
  full: 'The ride is full',
  withdrawn: 'Request withdrawn',
  alreadyDecided: 'Already decided',
  ineligible: 'Rider no longer eligible',
  notOpen: 'Ride not taking riders',
};

/**
 * The creator's join-request inbox (Figma "Ride · Requests"). Accept and decline go through
 * respond_to_join_request, which locks the ride and re-checks capacity, so a seat is only
 * shown as taken after the database committed it.
 */
export function RideRequestsScreen({ navigation, route }: RootStackScreenProps<'RideRequests'>) {
  const repository = useRidesRepository();
  const { rideId } = route.params;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [deciding, setDeciding] = useState(false);
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  const [preview, setPreview] = useState<PinPreview | null>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);

  const load = useCallback(
    async (live = false) => {
      const current = ++generation.current;
      const [ride, requests] = await Promise.all([
        repository.getRide(rideId),
        repository.listRideRequests(rideId),
      ]);
      if (current !== generation.current) return;
      const failed = isPassingFailure(ride) || isPassingFailure(requests);
      setState((previous) =>
        live && failed && previous.status === 'ready'
          ? previous
          : { status: 'ready', ride, requests },
      );
    },
    [repository, rideId],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // New requests and withdrawals appear by themselves (VROAM-25). A decision in progress
  // reloads when it finishes, so a signal during it is left to that reload.
  useLiveRefresh({ rideId }, () => {
    if (!inFlight.current) void load(true);
  });

  const reload = () => {
    setState({ status: 'loading' });
    void load();
  };

  const decide = async (request: RideRequest, accept: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setDeciding(true);
    setNotice(null);
    const result = await repository.respondToJoinRequest(request.id, accept);
    if (!result.ok) {
      setNotice({
        title: refusalTitles[result.error.kind] ?? (accept ? 'Not accepted' : 'Not declined'),
        message: result.error.message,
      });
    }
    await load();
    inFlight.current = false;
    setDeciding(false);
  };

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const requests = state.status === 'ready' && state.requests.ok ? state.requests.data : [];
  const pending = requests.filter((r) => r.status === 'pending');
  const decided = requests.filter(isDecided);
  // Requesters' pins the database shares with the creator (VROAM-18), keyed by request id.
  const focused = useIsFocused();
  const riders = useRiderLocations(rideId, pending.map((r) => r.id).join(','), {
    active: focused && pending.length > 0,
    poll: true,
  });
  const pinsByRequest = new Map(
    riders.state.status === 'ready'
      ? riders.state.riders.filter((r) => r.status === 'pending').map((r) => [r.entryId, r])
      : [],
  );
  // Read from the latest data, so a pin the creator may no longer see closes the sheet.
  const previewRider = preview ? pinsByRequest.get(preview.requestId) : undefined;
  const previewPoint =
    preview && previewRider
      ? preview.kind === 'pickup'
        ? previewRider.pickupPoint
        : previewRider.dropoffPoint
      : null;

  return (
    <Screen
      testID="ride-requests-screen"
      header={
        <AppBar
          title={rideReference(rideId)}
          subtitle={ride ? seatsLine(ride.seatsLimit, ride.filledSeats) : undefined}
          onBack={navigation.goBack}
        />
      }
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading requests…" testID="ride-requests-loading">
          <ListSkeleton row="request" count={3} />
        </SkeletonArea>
      ) : !state.requests.ok ? (
        <ErrorState
          status="Couldn’t load"
          title={
            state.requests.error.kind === 'notFound'
              ? 'Requests aren’t available'
              : 'Requests didn’t load'
          }
          description={
            state.requests.error.kind === 'notFound'
              ? 'Only the ride’s creator can see its join requests.'
              : state.requests.error.message
          }
          onRetry={state.requests.error.kind === 'notFound' ? undefined : reload}
        />
      ) : (
        <>
          {ride ? (
            <AppText variant="subtitle" color="secondary">
              {routeLine(ride.origin, ride.destination)}
            </AppText>
          ) : null}
          {notice ? (
            <InfoPanel
              tone="danger"
              live
              title={notice.title}
              message={notice.message}
              testID="request-decision-notice"
            />
          ) : null}
          <View style={styles.section}>
            <AppText variant="section" accessibilityRole="header">
              {`Requests (${pending.length})`}
            </AppText>
            {pending.length === 0 ? (
              <EmptyState
                title="No pending requests"
                description="Members of the communities this ride is shared with can request to join. New requests appear here."
              />
            ) : (
              <View>
                {pending.map((request) => (
                  <Fragment key={request.id}>
                    <RequestCard
                      name={request.requesterName}
                      photo={
                        request.requesterPhotoUrl ? { uri: request.requesterPhotoUrl } : undefined
                      }
                      pickup={request.origin}
                      destination={request.destination}
                      disabled={deciding}
                      onViewPickup={pinAction(pinsByRequest.get(request.id), 'pickup', setPreview)}
                      onViewDropoff={pinAction(
                        pinsByRequest.get(request.id),
                        'dropoff',
                        setPreview,
                      )}
                      onAccept={() => void decide(request, true)}
                      onReject={() => void decide(request, false)}
                    />
                    <Divider />
                  </Fragment>
                ))}
              </View>
            )}
          </View>
          {decided.length > 0 ? (
            <View style={styles.section}>
              <AppText variant="section" accessibilityRole="header">
                Earlier requests
              </AppText>
              <View>
                {decided.map((request) => {
                  const copy =
                    request.status === 'cancelled' && ride && !isBeforeStart(ride.status)
                      ? closedCopy
                      : decidedCopy[request.status];
                  return (
                    <Fragment key={request.id}>
                      <View
                        style={styles.decidedRow}
                        accessible
                        accessibilityLabel={`${request.requesterName}, ${request.origin} to ${request.destination}, ${copy.label}`}
                      >
                        <View style={styles.decidedText}>
                          <AppText variant="label">{request.requesterName}</AppText>
                          <AppText variant="caption" color="secondary">
                            {routeLine(request.origin, request.destination)}
                          </AppText>
                        </View>
                        <StatusPill label={copy.label} tone={copy.tone} />
                      </View>
                      <Divider />
                    </Fragment>
                  );
                })}
              </View>
            </View>
          ) : null}
        </>
      )}
      <PinPreviewSheet
        pin={
          previewRider && previewPoint && preview
            ? {
                kind: preview.kind,
                label: preview.kind === 'pickup' ? previewRider.pickup : previewRider.dropoff,
                point: previewPoint,
                title: preview.kind === 'pickup' ? 'Pickup' : 'Drop-off',
              }
            : null
        }
        title={
          previewRider && preview
            ? `${previewRider.name}’s ${preview.kind === 'pickup' ? 'pickup' : 'drop-off'}`
            : ''
        }
        onClose={() => setPreview(null)}
      />
    </Screen>
  );
}

interface PinPreview {
  requestId: string;
  kind: 'pickup' | 'dropoff';
}

/** Opens the map preview for a shared pin; undefined (no button) when there is none. */
function pinAction(
  rider: RiderLocation | undefined,
  kind: PinPreview['kind'],
  open: (preview: PinPreview) => void,
): (() => void) | undefined {
  const point = kind === 'pickup' ? rider?.pickupPoint : rider?.dropoffPoint;
  if (!rider || !point) return undefined;
  return () => open({ requestId: rider.entryId, kind });
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  decidedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  decidedText: { flex: 1, gap: spacing.xxs, paddingVertical: spacing.xl },
});
