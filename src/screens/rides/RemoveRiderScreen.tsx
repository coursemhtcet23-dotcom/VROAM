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
import { firstNameOf } from '../../features/onboarding/greeting';
import { isBeforeStart } from '../../features/rides/rideLifecycle';
import type { RideError } from '../../features/rides/ridesRepository';
import { rideReference, seatsLine } from '../../features/rides/rideSummary';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import { useRideLobby } from '../../features/rides/useRideLobby';
import { backToLobby } from '../../navigation/rideNavigation';
import type { RootStackScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

/**
 * Creator's remove-rider confirmation (Figma 14:57). remove_ride_member is creator-only and
 * allowed only before start; it releases the seat (reopening a full ride) and notifies the
 * rider in one transaction. The lobby then shows the committed members.
 */
export function RemoveRiderScreen({ navigation, route }: RootStackScreenProps<'RemoveRider'>) {
  const repository = useRidesRepository();
  const { rideId, memberId } = route.params;
  const { state, reload, refresh } = useRideLobby(rideId);
  const [error, setError] = useState<RideError | null>(null);
  const [removing, setRemoving] = useState(false);
  const inFlight = useRef(false);

  const remove = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRemoving(true);
    setError(null);
    const result = await repository.removeRideMember(memberId);
    inFlight.current = false;
    setRemoving(false);
    if (result.ok) {
      backToLobby(navigation, rideId);
      return;
    }
    setError(result.error);
    void refresh();
  };

  const ride = state.status === 'ready' && state.ride.ok ? state.ride.data : null;
  const member =
    state.status === 'ready' && state.members.ok
      ? state.members.data.find((m) => m.id === memberId && !m.isCreator)
      : undefined;
  const removable = ride !== null && member !== undefined && isBeforeStart(ride.status);
  const firstName = member ? firstNameOf(member.name) || member.name : '';

  return (
    <Screen
      testID="remove-rider-screen"
      header={<AppBar title={rideReference(rideId)} onBack={navigation.goBack} />}
      footer={
        <View style={styles.actions}>
          {removable ? (
            <Button
              label="Remove rider"
              variant="destructive"
              loading={removing}
              onPress={() => void remove()}
            />
          ) : null}
          <Button
            label={removable ? 'Keep rider' : 'Back to lobby'}
            variant="secondary"
            onPress={navigation.goBack}
          />
        </View>
      }
    >
      {state.status === 'loading' ? (
        <SkeletonArea label="Loading rider…" testID="remove-rider-loading">
          <RideDetailSkeleton />
        </SkeletonArea>
      ) : !state.members.ok ? (
        <ErrorState
          status="Couldn’t load"
          title="This rider didn’t load"
          description={state.members.error.message}
          onRetry={state.members.error.kind === 'notFound' ? undefined : reload}
        />
      ) : !removable || !member || !ride ? (
        <InfoPanel
          tone="danger"
          title="This rider can’t be removed"
          message="They may have already left or been removed, or the ride has started or been cancelled."
          testID="remove-rider-unavailable"
        />
      ) : (
        <>
          <StateMessage
            pill={{ label: 'Creator action' }}
            title={`Remove ${member.name}?`}
            description={`Only the creator can remove a rider before the ride starts. ${firstName} will see that they were removed, and their seat will reopen.`}
          />
          <SummaryCard
            title="After removal"
            rows={[
              {
                label: 'Capacity',
                value: seatsLine(ride.seatsLimit, Math.max(1, ride.filledSeats - 1)),
              },
              { label: 'Fare split', value: `${firstName} won’t be included` },
            ]}
          />
        </>
      )}
      {error ? (
        <InfoPanel tone="danger" live title="Rider not removed" message={error.message} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
});
