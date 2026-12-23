import { StackActions } from '@react-navigation/native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  InfoPanel,
  LocationsMap,
  Screen,
  StateMessage,
  SummaryCard,
  type MapPin,
} from '../../components';
import { formatDeparture } from '../../features/rides/departureTime';
import { hasErrors, validateAudience, validateDetails } from '../../features/rides/rideDraft';
import {
  audienceTitle,
  capacityLine,
  fareSplitLine,
  joinNames,
  routeLine,
} from '../../features/rides/rideSummary';
import { useCreateRide } from '../../features/rides/RidesProvider';
import type { CreateRideScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

/** Details still needing attention before posting (e.g. the departure time has passed). */
const STALE_DETAILS = 'Some ride details need attention. Go back to Ride details to fix them.';

/**
 * Step 3 (Figma 14:21): summarizes exactly what will be posted, with a small map when From or
 * To is pinned (VROAM-17). "Post ride" waits for the
 * database to confirm the commit before showing the posted screen; repeated taps and
 * retries reuse the same request key, so they can't create a second ride.
 */
export function ReviewStepScreen({ navigation }: CreateRideScreenProps<'Review'>) {
  const { draft, post, posting } = useCreateRide();
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (validateAudience(draft.communityIds) || hasErrors(validateDetails(draft))) {
      setError(STALE_DETAILS);
      return;
    }
    const result = await post();
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    // Replaces the whole create flow, so back from the posted screen can't reach review.
    navigation.dispatch(StackActions.replace('RidePosted', { rideId: result.data }));
  };

  const rows = [
    { label: 'Route', value: routeLine(draft.origin, draft.destination) },
    {
      label: 'Departure',
      value: draft.departure ? formatDeparture(draft.departure) : 'Not set',
    },
    { label: 'Meeting point', value: draft.meetingPoint.trim() || 'Not set' },
    { label: 'Capacity', value: capacityLine(draft.seats) },
    { label: 'Fare split', value: fareSplitLine(draft.splitMethod, draft.rideType) },
    ...(draft.notes.trim() ? [{ label: 'Note', value: draft.notes.trim() }] : []),
  ];

  const pins: MapPin[] = [
    ...(draft.originPoint
      ? [{ kind: 'start' as const, label: draft.origin.trim(), point: draft.originPoint }]
      : []),
    ...(draft.destinationPoint
      ? [{ kind: 'end' as const, label: draft.destination.trim(), point: draft.destinationPoint }]
      : []),
  ];

  return (
    <Screen
      testID="create-ride-review-screen"
      header={<AppBar title="Create ride · Step 3 of 3" onBack={navigation.goBack} />}
      footer={
        <View style={styles.actions}>
          <Button
            label="Post ride"
            onPress={() => void submit()}
            loading={posting}
            disabled={posting}
          />
          <Button
            label="Edit audience"
            variant="secondary"
            disabled={posting}
            onPress={() => navigation.navigate('Audience')}
          />
        </View>
      }
    >
      <StateMessage
        pill={{ label: 'Review before posting', tone: 'brand' }}
        title="Review & post"
        description="Check the route, cost-sharing method, and who can see this ride."
      />
      <SummaryCard title="Ride summary" rows={rows} testID="ride-summary" />
      {pins.length > 0 ? (
        <>
          <LocationsMap pins={pins} testID="review-map" />
          <AppText variant="micro" color="secondary">
            The ride list shows place names only. Exact pins are shown to you and accepted riders.
          </AppText>
        </>
      ) : null}
      <InfoPanel
        title={audienceTitle(draft.audienceNames.length)}
        message={`Members of ${joinNames(draft.audienceNames)} only. Your exact meeting point is shared only with accepted riders. Phone and email aren’t shown.`}
      />
      {error ? (
        <InfoPanel tone="danger" title="Ride not posted" message={error} live testID="post-error" />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.lg },
});
