import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../../components';
import { combineDayAndTime, latestDeparture } from '../../features/rides/departureTime';
import { colors, elevation, radius, spacing } from '../../theme';

export interface DeparturePickerProps {
  /** Current value, or null for none yet. */
  value: Date | null;
  onSelect: (departure: Date) => void;
  onClose: () => void;
}

/**
 * Native date-and-time picker in the device time zone, limited to now … 30 days ahead.
 * Android shows its date dialog, then its time dialog; iOS shows an inline picker in a sheet.
 * Mount it only while open, so each opening starts from the current value.
 */
export function DeparturePicker({ value, onSelect, onClose }: DeparturePickerProps) {
  const [now] = useState(() => new Date());
  const initial = value ?? new Date(now.getTime() + 60 * 60_000);
  const [day, setDay] = useState<Date | null>(null);
  const [pending, setPending] = useState<Date>(initial);
  const insets = useSafeAreaInsets();

  if (Platform.OS === 'android') {
    const onDate = (event: DateTimePickerEvent, picked?: Date) => {
      if (event.type !== 'set' || !picked) {
        onClose();
        return;
      }
      setDay(picked);
    };
    const onTime = (event: DateTimePickerEvent, picked?: Date) => {
      const chosenDay = day;
      setDay(null);
      if (event.type === 'set' && picked && chosenDay)
        onSelect(combineDayAndTime(chosenDay, picked));
      onClose();
    };
    return day ? (
      <DateTimePicker value={initial} mode="time" onChange={onTime} />
    ) : (
      <DateTimePicker
        value={initial}
        mode="date"
        minimumDate={now}
        maximumDate={latestDeparture(now)}
        onChange={onDate}
      />
    );
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        />
        <View style={[styles.sheet, { paddingBottom: spacing.xxxl + insets.bottom }]}>
          <DateTimePicker
            value={pending}
            mode="datetime"
            display="inline"
            minimumDate={now}
            maximumDate={latestDeparture(now)}
            onChange={(_event, picked) => {
              if (picked) setPending(picked);
            }}
          />
          <Button
            label="Done"
            onPress={() => {
              onSelect(pending);
              onClose();
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.xxl,
    gap: spacing.xl,
    ...elevation.sheet,
  },
});
