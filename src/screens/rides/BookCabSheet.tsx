import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import {
  AppText,
  BottomSheet,
  Button,
  ErrorState,
  InfoPanel,
  LoadingState,
  StateMessage,
} from '../../components';
import { copyLocation, formatCoordinates } from '../../features/cab/cabCopy';
import { uber, type CabProvider } from '../../features/cab/cabProvider';
import { useCabLocations, type CabLocationsState } from '../../features/cab/useCabLocations';
import { useLocationRepository } from '../../features/location/LocationProvider';
import type { CabLocations, CabPlace } from '../../features/location/locationRepository';
import type { RideDetail, RideStatus } from '../../features/rides/ridesRepository';
import { colors, radius, sizes, spacing } from '../../theme';

import { CabStopsSection } from './CabStopsSection';

/** How long "copied" stays on screen. */
const COPIED_MS = 3000;

/** The only cab app offered for now (decision log #25). */
const PROVIDER: CabProvider = uber;

/** Ride statuses in which the creator can get help booking a cab (as get_ride_cab_locations). */
const BOOKABLE: readonly RideStatus[] = ['open', 'locked', 'in_progress'];

export const canBookCab = (ride: Pick<RideDetail, 'viewerRole' | 'status'>) =>
  ride.viewerRole === 'creator' && BOOKABLE.includes(ride.status);

/**
 * The "Book a cab" button and its sheet, on ride details and the ride lobby. Shown only to
 * the ride's creator while the ride is open, locked or in progress, and only when maps are
 * set up (the places come from the location functions). The database checks the same again.
 */
export function BookCabEntry({
  ride,
  onCabOpened,
}: {
  ride: RideDetail;
  /** The cab app opened from here; VROAM never learns whether a cab was booked. */
  onCabOpened?: () => void;
}) {
  const maps = useLocationRepository() !== null;
  const [open, setOpen] = useState(false);
  if (!maps || !canBookCab(ride)) return null;
  return (
    <>
      <Button
        label="Book a cab"
        variant="secondary"
        leading={<Ionicons name="car-outline" size={sizes.listIcon} color={colors.primary} />}
        accessibilityHint={`Opens ${PROVIDER.name} or copies exact locations to book a cab for this ride`}
        onPress={() => setOpen(true)}
        testID="book-cab-button"
      />
      <BookCabSheet
        rideId={ride.id}
        visible={open}
        onClose={() => setOpen(false)}
        onCabOpened={onCabOpened}
      />
    </>
  );
}

export interface BookCabSheetProps {
  rideId: string;
  visible: boolean;
  onClose: () => void;
  onCabOpened?: () => void;
}

/**
 * "Book a cab" (VROAM-22), for the ride's creator while the ride is open, locked or in
 * progress. Opens Uber with a pickup and stops in the creator's order, or with one pickup and
 * one drop-off, or copies one place at a time for any cab app. VROAM doesn't book or pay and never learns whether a cab was booked, so the
 * ride is still started in VROAM. The places are read afresh each time the sheet opens.
 */
export function BookCabSheet({ rideId, visible, onClose, onCabOpened }: BookCabSheetProps) {
  return (
    <BottomSheet visible={visible} title="Book a cab" onClose={onClose} testID="book-cab-sheet">
      {visible ? <BookCabContent rideId={rideId} onCabOpened={onCabOpened} /> : null}
    </BottomSheet>
  );
}

function BookCabContent({ rideId, onCabOpened }: { rideId: string; onCabOpened?: () => void }) {
  const { state, retry } = useCabLocations(rideId);
  return (
    <>
      <InfoPanel
        title="Start the ride in VROAM too"
        message="VROAM doesn’t book or pay for the cab and can’t tell whether one was booked. When everyone’s in, start the ride here as usual."
        testID="book-cab-reminder"
      />
      <CabBody state={state} onRetry={retry} onCabOpened={onCabOpened} />
    </>
  );
}

function CabBody({
  state,
  onRetry,
  onCabOpened,
}: {
  state: CabLocationsState;
  onRetry: () => void;
  onCabOpened?: () => void;
}) {
  switch (state.status) {
    case 'loading':
      return <LoadingState label="Loading places…" />;
    case 'error':
      return (
        <ErrorState
          status={state.error.kind === 'offline' ? 'No internet' : 'Couldn’t load'}
          title="Places didn’t load"
          description={
            state.error.kind === 'offline'
              ? 'You seem to be offline. Connect to the internet and try again.'
              : state.error.kind === 'sessionExpired'
                ? state.error.message
                : 'Something went wrong. Try again.'
          }
          onRetry={onRetry}
          testID="book-cab-error"
        />
      );
    case 'unavailable':
      return (
        <StateMessage
          title="Not available for this ride"
          description="Only the ride’s creator can use this, while the ride is open, full or in progress."
          testID="book-cab-unavailable"
        />
      );
    case 'ready':
      return <CabReady locations={state.locations} onCabOpened={onCabOpened} />;
  }
}

/** "Open in Uber" with the places in the creator's order, then the copy buttons. */
function CabReady({
  locations,
  onCabOpened,
}: {
  locations: CabLocations;
  onCabOpened?: () => void;
}) {
  return (
    <>
      <CabStopsSection locations={locations} provider={PROVIDER} onOpened={onCabOpened} />
      <CopyLocations locations={locations} />
    </>
  );
}

interface CopyOutcome {
  key: string;
  message: string;
  ok: boolean;
}

function CopyLocations({ locations }: { locations: CabLocations }) {
  const [copied, setCopied] = useState<CopyOutcome | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async (key: string, what: string, text: string, exact: boolean) => {
    const ok = await copyLocation(text, exact);
    const message = ok ? `${what} copied` : 'Couldn’t copy. Try again.';
    if (timer.current) clearTimeout(timer.current);
    setCopied({ key, message, ok });
    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
    AccessibilityInfo.announceForAccessibility(message);
  };

  const place = (key: string, label: string, who: string, value: CabPlace) => (
    <PlaceCopyRow
      key={key}
      label={label}
      who={who}
      place={value}
      outcome={copied && copied.key.startsWith(`${key}:`) ? copied : null}
      onCopyExact={(point) => void copy(`${key}:exact`, who, formatCoordinates(point), true)}
      onCopyName={() => void copy(`${key}:name`, `${who} name`, value.name.trim(), false)}
    />
  );

  return (
    <View style={styles.section} testID="book-cab-copy">
      <AppText variant="section" accessibilityRole="header">
        Copy exact locations
      </AppText>
      <AppText variant="subtitle" color="secondary">
        Copy one place at a time and paste it into the cab app. Check the pin there before booking.
        Use copied locations only to book this ride.
      </AppText>

      <View style={styles.group}>
        <AppText variant="subtitleStrong" accessibilityRole="header">
          Ride
        </AppText>
        {place('ride:start', 'Start', 'Ride start', locations.start)}
        {place('ride:end', 'End', 'Ride end', locations.end)}
      </View>

      {locations.riders.length === 0 ? (
        <AppText variant="caption" color="secondary" testID="book-cab-no-riders">
          No accepted riders yet.
        </AppText>
      ) : (
        locations.riders.map((rider) => (
          <View key={rider.entryId} style={styles.group} testID={`book-cab-rider-${rider.entryId}`}>
            <AppText variant="subtitleStrong" accessibilityRole="header">
              {rider.name}
            </AppText>
            {place(`${rider.entryId}:pickup`, 'Pickup', `${rider.name}’s pickup`, rider.pickup)}
            {place(
              `${rider.entryId}:dropoff`,
              'Drop-off',
              `${rider.name}’s drop-off`,
              rider.dropoff,
            )}
          </View>
        ))
      )}
    </View>
  );
}

interface PlaceCopyRowProps {
  label: string;
  /** e.g. "Alice Iyer’s pickup", for messages and screen readers. */
  who: string;
  place: CabPlace;
  outcome: CopyOutcome | null;
  onCopyExact: (point: NonNullable<CabPlace['point']>) => void;
  onCopyName: () => void;
}

function PlaceCopyRow({ label, who, place, outcome, onCopyExact, onCopyName }: PlaceCopyRowProps) {
  const point = place.point;
  return (
    <View style={styles.place}>
      <View
        accessible
        accessibilityLabel={`${who}: ${place.name}. ${point ? 'Exact pin' : 'No exact pin'}.`}
      >
        <AppText variant="captionMedium" color="secondary">
          {label}
        </AppText>
        <AppText variant="subtitleStrong">{place.name}</AppText>
        <AppText variant="caption" color="secondary">
          {point ? 'Exact pin' : 'No exact pin'}
        </AppText>
      </View>
      <View style={styles.actions}>
        {point ? (
          <Button
            label="Copy exact location"
            variant="secondary"
            style={styles.action}
            accessibilityHint={`Copies the exact location of ${who}`}
            onPress={() => onCopyExact(point)}
          />
        ) : null}
        <Button
          label="Copy place name"
          variant="secondary"
          style={styles.action}
          accessibilityHint={`Copies the place name of ${who}`}
          onPress={onCopyName}
        />
      </View>
      {outcome ? (
        <AppText variant="captionMedium" color={outcome.ok ? 'success' : 'danger'}>
          {outcome.message}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.lg },
  group: {
    gap: spacing.lg,
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.xl,
  },
  place: { gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  action: { flexGrow: 1, flexBasis: 150 },
});
