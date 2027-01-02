import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  Divider,
  ErrorState,
  InfoPanel,
  MemberRow,
  RideDetailSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import { canEnterFare, isFareEntered } from '../../features/rides/fares';
import { isBeforeStart } from '../../features/rides/rideLifecycle';
import type { RideDetail, RideError, RideStatus } from '../../features/rides/ridesRepository';
import { rideReference, routeLine, seatsLine } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useFareFlow } from '../../features/rides/useSettlement';
import { useRideLobby } from '../../features/rides/useRideLobby';
import { backToRideDetails } from '../../navigation/rideNavigation';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, radius, sizes, spacing } from '../../theme';
import { BookCabEntry } from './BookCabSheet';
import { RideChatLink } from './RideChatLink';
import { MeterSwitch } from './MeterSwitch';

/** What the lobby says once start, leave, remove and cancel are no longer possible. */
const afterStartCopy: Partial<
  Record<RideStatus, { title: string; message: string; danger?: boolean }>
> = {
  in_progress: {
    title: 'Ride started',
    message:
      'New requests are closed, and riders can no longer leave or be removed. After the ride, enter the fare you paid; it is split among the people above.',
  },
  awaiting_settlement: {
    title: 'Settling up',
    message: 'The fare has been entered and riders are settling their shares.',
  },
  completed: { title: 'Ride completed', message: 'This ride is complete.' },
  cancelled: {
    title: 'Ride cancelled',
    message:
      'Accepted riders and people with pending requests were notified. No fare is collected and nobody owes anything.',
    danger: true,
  },
};

/**
 * The creator's ride lobby (Figma 2:46): accepted members, capacity, and the actions allowed in
 * the ride's committed state. Before start the creator can remove riders, start early or
 * cancel; each opens a confirmation and goes through one database function.
 */
export function RideLobbyScreen({ navigation, route }: RootStackScreenProps<'RideLobby'>) {
  const { rideId } = route.params;
  const repository = useRidesRepository();
  const { state, reload } = useRideLobby(rideId);

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const { flow, error: flowError, reload: reloadFare } = useFareFlow(rideId, ride);
  const creator = ride !== null && ride.viewerRole === 'creator';
  const editable = creator && isBeforeStart(ride.status);
  const loaded = state.status === 'ready' && state.members.ok;
  const loadError =
    state.status !== 'ready'
      ? null
      : !state.members.ok
        ? state.members.error
        : !state.ride.ok
          ? state.ride.error
          : null;
  const started = ride !== null && (canEnterFare(ride.status) || isFareEntered(ride.status));
  const note = !ride
    ? undefined
    : flow?.flow === 'meter' && canEnterFare(ride.status)
      ? {
          title: 'Ride started',
          message:
            'New requests are closed, and riders can no longer leave or be removed. Everyone pays for the part they travel, when they get off.',
        }
      : afterStartCopy[ride.status];

  return (
    <Screen
      testID="ride-lobby-screen"
      header={
        <AppBar
          title={rideReference(rideId)}
          subtitle={ride ? seatsLine(ride.seatsLimit, ride.filledSeats) : undefined}
          onBack={navigation.goBack}
        />
      }
      footer={
        !loaded || !ride || !creator ? undefined : editable ? (
          <View style={styles.actions}>
            <Button
              label="Start Ride Now"
              variant="success"
              onPress={() => navigation.navigate('StartRide', { rideId })}
            />
            <Button
              label="Cancel ride"
              variant="secondary"
              onPress={() => navigation.navigate('CancelRide', { rideId })}
            />
          </View>
        ) : started && !flow ? (
          flowError ? (
            <Button label="Try again" variant="secondary" onPress={reloadFare} />
          ) : undefined
        ) : started && flow?.flow === 'meter' ? (
          <Button
            label={canEnterFare(ride.status) ? 'Ride in progress' : 'Fare and payments'}
            onPress={() => navigation.navigate('MeterRide', { rideId })}
          />
        ) : canEnterFare(ride.status) ? (
          <View style={styles.actions}>
            <Button
              label="Enter actual fare"
              onPress={() => navigation.navigate('EnterFare', { rideId })}
            />
            {flow?.canSwitch ? (
              <MeterSwitch
                rideId={rideId}
                to="meter"
                onSwitched={() => navigation.navigate('MeterRide', { rideId })}
              />
            ) : null}
          </View>
        ) : isFareEntered(ride.status) ? (
          <View style={styles.actions}>
            <Button
              label="Payment status"
              onPress={() => navigation.navigate('Settlement', { rideId })}
            />
            <Button
              label="View fare split"
              variant="secondary"
              onPress={() => navigation.navigate('FareSplit', { rideId })}
            />
          </View>
        ) : undefined
      }
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading ride lobby…" testID="ride-lobby-loading">
          <RideDetailSkeleton heading={false} summaryRows={0} members={3} />
        </SkeletonArea>
      ) : loadError || !state.members.ok || !ride ? (
        <LobbyError error={loadError} onRetry={reload} />
      ) : (
        <>
          <View style={styles.section}>
            <AppText variant="caption" color="secondary" accessibilityRole="header">
              Members
            </AppText>
            <View>
              {state.members.data.map((member) => (
                <MemberRow
                  key={member.id}
                  name={member.name}
                  photo={member.photoUrl ? { uri: member.photoUrl } : undefined}
                  isCreator={member.isCreator}
                  onRemove={
                    editable
                      ? () => navigation.navigate('RemoveRider', { rideId, memberId: member.id })
                      : undefined
                  }
                />
              ))}
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ride details"
            onPress={() => backToRideDetails(navigation, rideId)}
            style={({ pressed }) => [styles.detailsLink, pressed && styles.pressed]}
          >
            <Ionicons name="calendar-outline" size={sizes.listIcon} color={colors.primary} />
            <AppText variant="subtitleStrong" style={styles.detailsLabel}>
              Ride Details
            </AppText>
          </Pressable>
          <RideChatLink
            rideId={rideId}
            route={routeLine(ride.origin, ride.destination)}
            refreshKey={`${ride.status}:${ride.filledSeats}`}
          />
          <BookCabEntry ride={ride} onCabOpened={() => void repository.noteUberOpened(rideId)} />
          <Divider />
          <Capacity ride={ride} />
          {flowError ? (
            <InfoPanel
              tone="danger"
              live
              title="Payment details didn’t load"
              message={flowError.message}
            />
          ) : null}
          {note ? (
            <InfoPanel
              testID="ride-lobby-state"
              tone={note.danger ? 'danger' : 'brand'}
              title={note.title}
              message={note.message}
            />
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Capacity({ ride }: { ride: RideDetail }) {
  return (
    <View style={styles.capacity} accessible>
      <AppText variant="caption" color="secondary">
        Ride capacity
      </AppText>
      <AppText variant="heading">{seatsLine(ride.seatsLimit, ride.filledSeats)}</AppText>
      <AppText variant="caption" color="secondary">
        The creator counts as one person.
      </AppText>
    </View>
  );
}

function LobbyError({ error, onRetry }: { error: RideError | null; onRetry: () => void }) {
  return error?.kind === 'notFound' ? (
    <ErrorState
      status="Not available"
      title="This lobby isn’t available"
      description="Only the ride’s creator can open its lobby."
    />
  ) : (
    <ErrorState
      status="Couldn’t load"
      title="The lobby didn’t load"
      description={error?.message ?? ''}
      onRetry={onRetry}
    />
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  actions: { gap: spacing.lg },
  detailsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: sizes.minTouchTarget,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  detailsLabel: { color: colors.primary },
  pressed: { backgroundColor: colors.surfaceMuted },
  capacity: { gap: spacing.xs },
});
