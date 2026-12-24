import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Camera,
  Map,
  type CameraRef,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type NativeSyntheticEvent,
} from 'react-native';

import { AppBar, AppText, Button, Screen, SearchField, TextField } from '../../components';
import {
  currentLocationMessages,
  getCurrentLocation,
} from '../../features/location/currentLocation';
import { useLocationRepository } from '../../features/location/LocationProvider';
import type { LocationError, LocationRepository } from '../../features/location/locationRepository';
import {
  DEFAULT_MAP_CENTER,
  DEFAULT_ZOOM,
  GEOAPIFY_CREDIT,
  GEOAPIFY_URL,
  MAP_CREDITS,
  mapStyleUrl,
  OSM_COPYRIGHT_URL,
  PICKED_ZOOM,
} from '../../features/location/mapConfig';
import { resolvePicker } from '../../features/location/pickLocation';
import {
  formatPoint,
  isAlmostSameSpot,
  PLACE_NAME_MAX,
  roundPoint,
  SEARCH_MIN_CHARS,
  validatePlaceName,
  type GeoPoint,
  type PlaceSuggestion,
} from '../../features/location/places';
import { useLocationSearch } from '../../features/location/useLocationSearch';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, radius, sizes, spacing } from '../../theme';

type AddressState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'found'; address: string }
  | { status: 'none' }
  | { status: 'failed'; error: LocationError };

/** Where the name came from: a suggestion or the user keep theirs when the pin moves. */
type NameSource = 'initial' | 'suggestion' | 'pin' | 'user';

/** Asks the user to check a pin that may not be exact (an address match or a location fix). */
export const CHECK_PIN_SEARCH =
  'Search results can be a little off. Check the pin is on the exact spot, and move the map to adjust it.';
export const checkPinLocation = (accuracyMetres: number | null) =>
  accuracyMetres === null
    ? 'Your location may be a little off. Check the pin is on the exact spot, and move the map to adjust it.'
    : `Your location may be off by about ${accuracyMetres} m. Check the pin is on the exact spot, and move the map to adjust it.`;
export const ALL_FAILED =
  'The map, address search and your location aren’t working right now. Check your internet connection, then try again.';

function SuggestionRow({ place, onPress }: { place: PlaceSuggestion; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={place.address ? `${place.name}, ${place.address}` : place.name}
      accessibilityHint="Chooses this place"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID={`suggestion-${place.key}`}
    >
      <Ionicons
        name={place.source === 'popular' ? 'star-outline' : 'location-outline'}
        size={sizes.listIcon}
        color={colors.textSecondary}
      />
      <View style={styles.rowText}>
        <AppText variant="label">{place.name}</AppText>
        {place.address ? (
          <AppText variant="caption" color="secondary" numberOfLines={2}>
            {place.address}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

function Picker({
  repository,
  navigation,
  route,
}: RootStackScreenProps<'LocationPicker'> & { repository: LocationRepository }) {
  const { requestId, title, initial, near, sharingNotice, other } = route.params;
  const startCenter = initial?.point ?? near ?? DEFAULT_MAP_CENTER;
  const camera = useRef<CameraRef>(null);
  const [point, setPoint] = useState<GeoPoint | null>(initial?.point ?? null);
  const [name, setName] = useState(initial?.name ?? '');
  const [nameSource, setNameSource] = useState<NameSource>('initial');
  const [nameError, setNameError] = useState<string | undefined>();
  const [address, setAddress] = useState<AddressState>({ status: 'idle' });
  const [searchFocused, setSearchFocused] = useState(false);
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  /** Remounts the map for "Try again" after it failed to load. */
  const [mapAttempt, setMapAttempt] = useState(0);
  const [locationFailed, setLocationFailed] = useState(false);
  const [checkPin, setCheckPin] = useState<string | null>(null);
  const lookup = useRef(0);
  const search = useLocationSearch(repository, point ?? startCenter);

  // Leaving without confirming hands back nothing (a no-op after a confirmation).
  useEffect(() => () => resolvePicker(requestId, null), [requestId]);

  const listMode = searchFocused || search.query.trim().length > 0;

  const moveCamera = (target: GeoPoint) =>
    camera.current?.flyTo({ center: [target.lng, target.lat], zoom: PICKED_ZOOM, duration: 600 });

  const lookUpAddress = (target: GeoPoint, fillName: boolean) => {
    const id = ++lookup.current;
    setAddress({ status: 'loading' });
    void repository.reverse(target).then((result) => {
      if (id !== lookup.current) return;
      if (!result.ok) {
        setAddress({ status: 'failed', error: result.error });
        return;
      }
      if (!result.data) {
        setAddress({ status: 'none' });
        return;
      }
      const found = result.data;
      setAddress({ status: 'found', address: found.address ?? found.name });
      if (fillName) {
        setName(found.name.slice(0, PLACE_NAME_MAX));
        setNameSource('pin');
        setNameError(undefined);
      }
    });
  };

  const choose = (place: PlaceSuggestion) => {
    lookup.current += 1; // a pending pin lookup must not replace this choice
    setPoint(place.point);
    setName(place.name.slice(0, PLACE_NAME_MAX));
    setNameSource('suggestion');
    setNameError(undefined);
    setAddress(place.address ? { status: 'found', address: place.address } : { status: 'idle' });
    setNotice(null);
    // VROAM's popular places are pinned by hand; address matches may be approximate.
    setCheckPin(place.source === 'search' ? CHECK_PIN_SEARCH : null);
    search.setQuery('');
    setSearchFocused(false);
    moveCamera(place.point);
  };

  const onRegionDidChange = (event: NativeSyntheticEvent<ViewStateChangeEvent>) => {
    // Only the user's own pan or zoom moves the pin; camera moves we start are already handled.
    if (!event.nativeEvent.userInteraction) return;
    const [lng, lat] = event.nativeEvent.center;
    const next = roundPoint({ lat, lng });
    setPoint(next);
    setNotice(null);
    setCheckPin(null); // the user has placed the pin themselves
    const fill = nameSource === 'pin' || nameSource === 'initial' || !name.trim();
    lookUpAddress(next, fill);
  };

  const locateMe = async () => {
    setLocating(true);
    setNotice(null);
    const result = await getCurrentLocation();
    setLocating(false);
    if (!result.ok) {
      setNotice(currentLocationMessages[result.reason]);
      setLocationFailed(true);
      return;
    }
    setLocationFailed(false);
    setCheckPin(checkPinLocation(result.accuracyMetres));
    setPoint(result.point);
    moveCamera(result.point);
    const fill = nameSource !== 'user' || !name.trim();
    if (fill) setName('');
    lookUpAddress(result.point, fill);
  };

  const confirm = () => {
    const error = validatePlaceName(name);
    setNameError(error ?? undefined);
    if (error || !point) return;
    resolvePicker(requestId, { name: name.trim(), point });
    navigation.goBack();
  };

  const retryMap = () => {
    setMapFailed(false);
    setMapAttempt((n) => n + 1);
  };
  const searchFailed = search.error !== null || search.popularError !== null;
  const allFailed = mapFailed && locationFailed && searchFailed;
  const retryAll = () => {
    retryMap();
    setLocationFailed(false);
    setNotice(null);
    search.retryPopular();
    search.retrySearch();
  };
  const sameSpot = other && isAlmostSameSpot(point, other.point) ? other.label : null;

  const addressLine = (() => {
    switch (address.status) {
      case 'loading':
        return 'Finding the address…';
      case 'found':
        return address.address;
      case 'none':
        return point ? `No address found here (${formatPoint(point)}). Type a name below.` : null;
      case 'failed':
        return address.error.message;
      default:
        return point
          ? formatPoint(point)
          : 'Move the map so the pin is on the place, or search above.';
    }
  })();

  return (
    <Screen
      testID="location-picker-screen"
      scroll={false}
      header={<AppBar title={title} onBack={navigation.goBack} />}
      contentStyle={styles.content}
      footer={
        listMode ? null : (
          <Button
            testID="confirm-location"
            label="Use this place"
            onPress={confirm}
            disabled={!point}
            accessibilityHint={point ? undefined : 'Choose a place first'}
          />
        )
      }
    >
      <View style={styles.searchRow}>
        <SearchField
          testID="location-search"
          label="Search for a place"
          placeholder="Search for a place"
          value={search.query}
          onChangeText={search.setQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          autoCapitalize="words"
        />
      </View>

      <View style={styles.flex}>
        <View
          style={styles.flex}
          accessibilityElementsHidden={listMode}
          importantForAccessibility={listMode ? 'no-hide-descendants' : 'auto'}
        >
          <View
            style={styles.mapBox}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Map
              key={mapAttempt}
              testID="location-map"
              style={styles.flex}
              mapStyle={mapStyleUrl()}
              attribution={false}
              logo={false}
              compass={false}
              touchRotate={false}
              touchPitch={false}
              onRegionDidChange={onRegionDidChange}
              onDidFailLoadingMap={() => setMapFailed(true)}
            >
              <Camera
                ref={camera}
                initialViewState={{
                  center: [startCenter.lng, startCenter.lat],
                  zoom: initial ? PICKED_ZOOM : DEFAULT_ZOOM,
                }}
              />
            </Map>
            <View pointerEvents="none" style={styles.pinLayer}>
              <Ionicons name="location" size={40} color={colors.destination} style={styles.pin} />
            </View>
          </View>
          {mapFailed && !allFailed ? (
            <View style={styles.mapFailed}>
              <AppText
                variant="caption"
                color="danger"
                accessibilityLiveRegion="polite"
                style={styles.flex}
              >
                The map couldn’t load. Search for the place, or use your current location.
              </AppText>
              <Button testID="retry-map" variant="tertiary" label="Try again" onPress={retryMap} />
            </View>
          ) : null}

          <View style={styles.panel}>
            {allFailed ? (
              <View style={styles.allFailed} testID="all-failed">
                <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
                  {ALL_FAILED}
                </AppText>
                <Button
                  testID="retry-all"
                  variant="secondary"
                  label="Try again"
                  onPress={retryAll}
                />
              </View>
            ) : null}
            <Button
              testID="use-current-location"
              variant="tertiary"
              label={locating ? 'Finding your location…' : 'Use my current location'}
              loading={locating}
              onPress={() => void locateMe()}
              leading={<Ionicons name="locate" size={sizes.listIcon} color={colors.primary} />}
            />
            {notice && !allFailed ? (
              <AppText variant="caption" color="danger" accessibilityLiveRegion="polite">
                {notice}
              </AppText>
            ) : null}
            {checkPin ? (
              <AppText
                variant="caption"
                color="primary"
                accessibilityLiveRegion="polite"
                testID="check-pin"
              >
                {checkPin}
              </AppText>
            ) : null}
            {sameSpot ? (
              <AppText
                variant="caption"
                color="primary"
                accessibilityLiveRegion="polite"
                testID="same-spot"
              >
                This is almost the same spot as {sameSpot}. Check you chose the right places.
              </AppText>
            ) : null}
            {addressLine ? (
              <AppText
                variant="caption"
                color={address.status === 'failed' ? 'danger' : 'secondary'}
                accessibilityLiveRegion="polite"
                testID="pin-address"
              >
                {addressLine}
              </AppText>
            ) : null}
            {sharingNotice ? (
              <AppText variant="caption" color="secondary" testID="sharing-notice">
                {sharingNotice}
              </AppText>
            ) : null}
            <TextField
              testID="place-name"
              label="Place name"
              placeholder="e.g. VJTI main gate"
              value={name}
              onChangeText={(text) => {
                setName(text);
                setNameSource('user');
                if (nameError) setNameError(undefined);
              }}
              error={nameError}
              maxLength={PLACE_NAME_MAX}
              autoCapitalize="words"
              helperText="Riders see this name. Exact pins are shown only to people on the ride."
            />
            <View style={styles.credits}>
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(GEOAPIFY_URL)}
              >
                <AppText variant="micro" color="brand">
                  {GEOAPIFY_CREDIT}
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(OSM_COPYRIGHT_URL)}
              >
                <AppText variant="micro" color="secondary">
                  {MAP_CREDITS}
                </AppText>
              </Pressable>
            </View>
          </View>
        </View>
        {listMode ? (
          <ScrollView
            style={styles.overlay}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            testID="location-results"
          >
            {search.popular.length > 0 ? (
              <AppText variant="subtitleStrong" color="secondary" accessibilityRole="header">
                Popular places
              </AppText>
            ) : null}
            {search.popular.map((place) => (
              <SuggestionRow key={place.key} place={place} onPress={() => choose(place)} />
            ))}
            {search.popularError ? (
              <Pressable accessibilityRole="button" onPress={search.retryPopular}>
                <AppText variant="caption" color="danger">
                  Popular places couldn’t load. Tap to try again.
                </AppText>
              </Pressable>
            ) : null}

            {search.results.length > 0 ? (
              <AppText variant="subtitleStrong" color="secondary" accessibilityRole="header">
                Search results
              </AppText>
            ) : null}
            {search.results.map((place) => (
              <SuggestionRow key={place.key} place={place} onPress={() => choose(place)} />
            ))}
            <View accessibilityLiveRegion="polite">
              {search.searching ? (
                <View style={styles.inline}>
                  <ActivityIndicator color={colors.primary} />
                  <AppText variant="caption" color="secondary">
                    Searching…
                  </AppText>
                </View>
              ) : null}
              {search.query.trim().length > 0 && search.query.trim().length < SEARCH_MIN_CHARS ? (
                <AppText variant="caption" color="secondary">
                  Type at least {SEARCH_MIN_CHARS} characters to search addresses.
                </AppText>
              ) : null}
              {search.noResults && search.popular.length === 0 ? (
                <AppText variant="caption" color="secondary">
                  No places found. Try another name, or close the search and move the map to place
                  the pin.
                </AppText>
              ) : null}
              {search.error ? (
                <AppText variant="caption" color="danger">
                  {search.error.message}
                </AppText>
              ) : null}
            </View>
            <AppText variant="micro" color="secondary">
              Search results are {GEOAPIFY_CREDIT.toLowerCase()}.
            </AppText>
          </ScrollView>
        ) : null}
      </View>
    </Screen>
  );
}

/**
 * Full-screen location picker (VROAM-17; no Figma frame, built from the Ride details form's
 * tokens). Search (popular places first, then addresses), a map with a fixed centre pin, the
 * phone's current location, and an editable name. Hands the confirmed name and pin back to
 * the opener through pickLocation.ts.
 */
export function LocationPickerScreen(props: RootStackScreenProps<'LocationPicker'>) {
  const repository = useLocationRepository();
  if (!repository) throw new Error('LocationPicker requires a LocationRepositoryProvider');
  return <Picker {...props} repository={repository} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 0 },
  searchRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.gutter,
    paddingVertical: spacing.lg,
  },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: colors.surface },
  list: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxxl, gap: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: sizes.minTouchTarget,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowPressed: { backgroundColor: colors.surfaceMuted },
  rowText: { flex: 1, gap: spacing.xxs },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  mapBox: { flex: 1, minHeight: 180, backgroundColor: colors.surfaceMuted },
  pinLayer: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  // The pin's tip, not its centre, marks the map centre.
  pin: { marginBottom: 40 },
  panel: {
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.lg,
    gap: spacing.md,
    borderTopLeftRadius: radius.md,
    borderTopRightRadius: radius.md,
  },
  credits: { gap: spacing.xxs },
  mapFailed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.gutter,
  },
  allFailed: { gap: spacing.md },
});
