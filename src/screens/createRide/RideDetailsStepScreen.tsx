import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  LocationPinRow,
  PickerField,
  Screen,
  TextField,
} from '../../components';
import { usePickLocation } from '../../features/location/pickLocation';
import { useLocationRepository } from '../../features/location/LocationProvider';
import { formatDeparture } from '../../features/rides/departureTime';
import {
  hasErrors,
  MAX_SEATS,
  MEETING_POINT_MAX,
  MIN_SEATS,
  NOTES_MAX,
  ROUTE_LABEL_MAX,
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
 * Step 2 (Figma 2:38): route labels, departure, total people (creator included), ride type,
 * split method, meeting point and an optional note. From and To can also be pinned on a map
 * (VROAM-17); typing a different name drops the pin. Pins never feed distances or fares.
 * Distance-based split and Women Only are not offered (unapproved product decisions).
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

  const maps = useLocationRepository() !== null;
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
      <TextField
        label="From"
        placeholder="e.g. Borivali West"
        value={draft.origin}
        onChangeText={(origin) => change({ origin, originPoint: null }, 'origin', 'destination')}
        error={errors.origin}
        maxLength={ROUTE_LABEL_MAX}
        autoCapitalize="words"
        returnKeyType="next"
      />
      {maps ? (
        <LocationPinRow
          testID="origin-pin"
          label="From"
          pinned={draft.originPoint !== null}
          onPick={() =>
            pickOrigin({
              title: 'From',
              initial: draft.originPoint ? { name: draft.origin, point: draft.originPoint } : null,
              near: draft.destinationPoint,
            })
          }
          onRemove={() => update({ originPoint: null })}
        />
      ) : null}
      <TextField
        label="To"
        placeholder="e.g. NMIMS (Via Park)"
        value={draft.destination}
        onChangeText={(destination) =>
          change({ destination, destinationPoint: null }, 'destination')
        }
        error={errors.destination}
        maxLength={ROUTE_LABEL_MAX}
        autoCapitalize="words"
      />
      {maps ? (
        <LocationPinRow
          testID="destination-pin"
          label="To"
          pinned={draft.destinationPoint !== null}
          onPick={() =>
            pickDestination({
              title: 'To',
              initial: draft.destinationPoint
                ? { name: draft.destination, point: draft.destinationPoint }
                : null,
              near: draft.originPoint,
            })
          }
          onRemove={() => update({ destinationPoint: null })}
        />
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
