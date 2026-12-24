import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  PickerField,
  PlaceField,
  Screen,
  TextField,
} from '../../components';
import { usePickLocation } from '../../features/location/pickLocation';
import { isAlmostSameSpot } from '../../features/location/places';
import { formatDeparture } from '../../features/rides/departureTime';
import {
  hasErrors,
  MAX_SEATS,
  MEETING_POINT_MAX,
  MIN_SEATS,
  NOTES_MAX,
  validateDetails,
  type DetailsErrors,
  type RideType,
} from '../../features/rides/rideDraft';
import { rideTypeLabel, seatsLine } from '../../features/rides/rideSummary';
import { useCreateRide } from '../../features/rides/RidesProvider';
import type { CreateRideScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';
import { DeparturePicker } from './DeparturePicker';

const seatOptions = Array.from({ length: MAX_SEATS - MIN_SEATS + 1 }, (_, i) => MIN_SEATS + i);
const rideTypes: readonly RideType[] = ['cab', 'auto', 'bike'];

function FieldError({ message }: { message?: string }) {
  return message ? (
    <AppText variant="micro" color="danger" accessibilityLiveRegion="polite">
      {message}
    </AppText>
  ) : null;
}

/**
 * Step 2 (Figma 2:38): From and To, departure, total people (creator included), ride type,
 * split method, meeting point and an optional note. From and To must be confirmed on the map
 * (VROAM-23): the fields open the location picker, and Next says which one is still missing.
 * Pins never feed distances or fares. Distance-based split and Women Only are not offered
 * (unapproved product decisions).
 */
export function RideDetailsStepScreen({ navigation }: CreateRideScreenProps<'Details'>) {
  const { draft, update } = useCreateRide();
  const [errors, setErrors] = useState<DetailsErrors>({});
  const [pickerOpen, setPickerOpen] = useState(false);

  const change = (patch: Parameters<typeof update>[0], ...fields: (keyof DetailsErrors)[]) => {
    update(patch);
    if (fields.some((f) => errors[f])) {
      setErrors((prev) => {
        const next = { ...prev };
        for (const f of fields) delete next[f];
        return next;
      });
    }
  };

  const pickOrigin = usePickLocation(({ name, point }) =>
    change({ origin: name, originPoint: point }, 'origin', 'destination'),
  );
  const pickDestination = usePickLocation(({ name, point }) =>
    change({ destination: name, destinationPoint: point }, 'destination'),
  );

  const next = () => {
    const found = validateDetails(draft);
    setErrors(found);
    if (!hasErrors(found)) navigation.navigate('Review');
  };

  return (
    <Screen
      testID="create-ride-details-screen"
      header={<AppBar title="Step 2 of 3 · Ride details" onBack={navigation.goBack} />}
      footer={<Button label="Next: Review & post" onPress={next} />}
    >
      <PlaceField
        testID="origin-field"
        label="From"
        name={draft.originPoint ? draft.origin : null}
        placeholder="Choose where the ride starts"
        error={errors.origin}
        onPress={() =>
          pickOrigin({
            title: 'From',
            initial: draft.originPoint ? { name: draft.origin, point: draft.originPoint } : null,
            near: draft.destinationPoint,
            other: draft.destinationPoint ? { label: 'To', point: draft.destinationPoint } : null,
          })
        }
      />
      <PlaceField
        testID="destination-field"
        label="To"
        name={draft.destinationPoint ? draft.destination : null}
        placeholder="Choose where the ride ends"
        error={errors.destination}
        onPress={() =>
          pickDestination({
            title: 'To',
            initial: draft.destinationPoint
              ? { name: draft.destination, point: draft.destinationPoint }
              : null,
            near: draft.originPoint,
            other: draft.originPoint ? { label: 'From', point: draft.originPoint } : null,
          })
        }
      />
      {isAlmostSameSpot(draft.originPoint, draft.destinationPoint) ? (
        <AppText
          variant="micro"
          color="primary"
          testID="same-spot-warning"
          accessibilityLiveRegion="polite"
        >
          From and To are almost the same spot. Check you chose the right places.
        </AppText>
      ) : null}

      <PickerField
        testID="departure-field"
        label="Departure Time"
        value={draft.departure ? formatDeparture(draft.departure) : null}
        placeholder="Choose date and time"
        icon="calendar-outline"
        onPress={() => setPickerOpen(true)}
        error={errors.departure}
      />
      {pickerOpen ? (
        <DeparturePicker
          value={draft.departure}
          onSelect={(departure) => change({ departure }, 'departure')}
          onClose={() => setPickerOpen(false)}
        />
      ) : null}

      <View style={styles.group}>
        <AppText variant="subtitle" color="secondary">
          Total people, including you
        </AppText>
        <ChoiceChipGroup label="Total people, including you">
          {seatOptions.map((seats) => (
            <ChoiceChip
              key={seats}
              label={String(seats)}
              selected={draft.seats === seats}
              onPress={() => change({ seats }, 'seats')}
            />
          ))}
        </ChoiceChipGroup>
        <AppText variant="micro" color="secondary">
          {seatsLine(draft.seats, 1)}
        </AppText>
        <FieldError message={errors.seats} />
      </View>

      <View style={styles.group}>
        <AppText variant="subtitle" color="secondary">
          Ride Type
        </AppText>
        <ChoiceChipGroup label="Ride Type">
          {rideTypes.map((rideType) => (
            <ChoiceChip
              key={rideType}
              label={rideTypeLabel(rideType)}
              selected={draft.rideType === rideType}
              onPress={() => change({ rideType }, 'rideType')}
            />
          ))}
        </ChoiceChipGroup>
        <FieldError message={errors.rideType} />
      </View>

      <View style={styles.group}>
        <AppText variant="subtitle" color="secondary">
          Split Method
        </AppText>
        <ChoiceChipGroup label="Split Method">
          <ChoiceChip
            label="Equal Split"
            selected={draft.splitMethod === 'equal'}
            onPress={() => change({ splitMethod: 'equal' }, 'splitMethod')}
          />
          <ChoiceChip
            label="Distance Based"
            selected={false}
            disabled
            accessibilityHint="Not available yet"
            onPress={() => undefined}
          />
        </ChoiceChipGroup>
        <AppText variant="micro" color="secondary">
          Distance-based split isn’t available yet, so the fare is shared equally.
        </AppText>
        <FieldError message={errors.splitMethod} />
      </View>

      <TextField
        label="Meet Point / Landmark (optional)"
        placeholder="e.g. Meet outside Gate 1"
        value={draft.meetingPoint}
        onChangeText={(meetingPoint) => change({ meetingPoint }, 'meetingPoint')}
        error={errors.meetingPoint}
        maxLength={MEETING_POINT_MAX}
      />
      <TextField
        label="Note for riders (optional)"
        placeholder="e.g. Two small bags"
        value={draft.notes}
        onChangeText={(notes) => change({ notes }, 'notes')}
        error={errors.notes}
        maxLength={NOTES_MAX}
        multiline
      />

      <AppText variant="micro" color="secondary">
        Women-only matching is not in the MVP. Your gender is not collected or shown.
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.md },
});
