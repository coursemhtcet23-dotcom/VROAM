import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, TextInput, View } from 'react-native';

import {
  AppText,
  Avatar,
  Button,
  ChoiceChip,
  ChoiceChipGroup,
  Divider,
  EmptyState,
  ErrorState,
  InfoPanel,
  ListSkeleton,
  RideCard,
  Screen,
  SearchField,
  SkeletonArea,
  StateMessage,
  SummaryCard,
} from '../../components';
import { formatMemberCount } from '../../features/communities/communityCopy';
import { formatDayHeading, formatDeparture } from '../../features/rides/departureTime';
import type { RideType } from '../../features/rides/rideDraft';
import {
  dayFilterLabel,
  hasActiveFilters,
  noFilters,
  SEARCH_MAX,
  SEAT_FILTER_OPTIONS,
  searchSummaryRows,
  seatFilterLabel,
  type DayFilter,
  type RideFilters,
} from '../../features/rides/rideFilters';
import type { FeedRide } from '../../features/rides/ridesRepository';
import {
  fareSplitLine,
  joinNames,
  rideTypeLabel,
  seatsLeft,
  seatsLine,
} from '../../features/rides/rideSummary';
import { useCommunityRideFeed } from '../../features/rides/useCommunityRideFeed';
import type { RootStackScreenProps } from '../../navigation/types';
import { colors, sizes, spacing } from '../../theme';

/** Typing pauses this long before the search is sent. */
const SEARCH_DEBOUNCE_MS = 350;
const DAY_OPTIONS: readonly DayFilter[] = ['any', 'today', 'tomorrow'];
const TYPE_OPTIONS: readonly RideType[] = ['cab', 'auto', 'bike'];

type FeedItem =
  { kind: 'heading'; key: string; label: string } | { kind: 'ride'; key: string; ride: FeedRide };

/** Rides grouped under day headings ("Today", "Tomorrow", "Wed 23 Dec"), keeping feed order. */
function withDayHeadings(rides: readonly FeedRide[], now: Date): FeedItem[] {
  const items: FeedItem[] = [];
  let lastLabel = '';
  for (const ride of rides) {
    const label = formatDayHeading(ride.departure, now);
    if (label !== lastLabel) {
      items.push({ kind: 'heading', key: `day-${label}`, label });
      lastLabel = label;
    }
    items.push({ kind: 'ride', key: ride.id, ride });
  }
  return items;
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Community rides feed (Figma 2:30) with the no-results state (14:17). Rides come from
 * list_community_rides, which only returns open, future rides shared with this community
 * when the user is an active member; search and filters only narrow that list.
 */
export function CommunityRidesScreen({
  navigation,
  route,
}: RootStackScreenProps<'CommunityRides'>) {
  const { communityId, name, logoUrl, memberCount } = route.params;
  const [searchText, setSearchText] = useState('');
  const search = useDebounced(searchText, SEARCH_DEBOUNCE_MS);
  const [choices, setChoices] = useState<Omit<RideFilters, 'search'>>(noFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchRef = useRef<ComponentRef<typeof TextInput>>(null);

  const filters = useMemo<RideFilters>(() => ({ ...choices, search }), [choices, search]);
  const { state, retry, refresh, loadMore } = useCommunityRideFeed(communityId, filters);
  const filtered = hasActiveFilters(filters);

  const items = useMemo(
    () => (state.status === 'ready' ? withDayHeadings(state.rides, new Date()) : []),
    [state],
  );

  const clearFilters = () => {
    setSearchText('');
    setChoices(noFilters);
  };
  const changeSearch = () => {
    setFiltersOpen(true);
    searchRef.current?.focus();
  };
  const setChoice = (patch: Partial<Omit<RideFilters, 'search'>>) =>
    setChoices((prev) => ({ ...prev, ...patch }));

  const header = (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={navigation.goBack}
        hitSlop={spacing.md}
        style={styles.iconButton}
      >
        <Ionicons name="arrow-back" size={sizes.listIcon} color={colors.textPrimary} />
      </Pressable>
      <Avatar
        size={sizes.headerCrest}
        source={logoUrl ? { uri: logoUrl } : undefined}
        name={name}
      />
      <View style={styles.identity} accessible accessibilityRole="header">
        <AppText variant="section" numberOfLines={1}>
          {name}
        </AppText>
        <AppText variant="subtitle" color="secondary">
          {formatMemberCount(memberCount)}
        </AppText>
      </View>
    </View>
  );

  const tools = (
    <View style={styles.tools}>
      <View style={styles.searchRow}>
        <SearchField
          ref={searchRef}
          label={`Search rides in ${name}`}
          placeholder={`Search rides in ${name}`}
          value={searchText}
          onChangeText={setSearchText}
          maxLength={SEARCH_MAX}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filters"
          accessibilityState={{ expanded: filtersOpen }}
          onPress={() => setFiltersOpen((open) => !open)}
          style={styles.iconButton}
        >
          <Ionicons
            name={filtersOpen ? 'options' : 'options-outline'}
            size={sizes.listIcon}
            color={filtered ? colors.primary : colors.textPrimary}
          />
        </Pressable>
      </View>
      {filtersOpen ? (
        <View style={styles.filters} testID="ride-filters">
          <AppText variant="subtitle" color="secondary">
            Departure
          </AppText>
          <ChoiceChipGroup label="Departure">
            {DAY_OPTIONS.map((day) => (
              <ChoiceChip
                key={day}
                label={dayFilterLabel(day)}
                selected={choices.day === day}
                onPress={() => setChoice({ day })}
              />
            ))}
          </ChoiceChipGroup>
          <AppText variant="subtitle" color="secondary">
            Ride type
          </AppText>
          <ChoiceChipGroup label="Ride type">
            <ChoiceChip
              label="Any type"
              selected={choices.rideType === null}
              onPress={() => setChoice({ rideType: null })}
            />
            {TYPE_OPTIONS.map((type) => (
              <ChoiceChip
                key={type}
                label={rideTypeLabel(type)}
                selected={choices.rideType === type}
                onPress={() => setChoice({ rideType: type })}
              />
            ))}
          </ChoiceChipGroup>
          <AppText variant="subtitle" color="secondary">
            Seats needed
          </AppText>
          <ChoiceChipGroup label="Seats needed">
            <ChoiceChip
              label="Any seats"
              selected={choices.minSeats === null}
              onPress={() => setChoice({ minSeats: null })}
            />
            {SEAT_FILTER_OPTIONS.map((seats) => (
              <ChoiceChip
                key={seats}
                label={seatFilterLabel(seats)}
                selected={choices.minSeats === seats}
                onPress={() => setChoice({ minSeats: seats })}
              />
            ))}
          </ChoiceChipGroup>
        </View>
      ) : null}
      {state.status === 'ready' && state.refreshError ? (
        <InfoPanel
          tone="danger"
          live
          title="Couldn’t refresh"
          message={`${state.refreshError.message} Showing rides from the last successful refresh.`}
          testID="feed-stale-banner"
        />
      ) : null}
    </View>
  );

  const emptyContent =
    state.status === 'loading' ? (
      <SkeletonArea label="Loading rides…" testID="feed-loading">
        <ListSkeleton row="ride" count={4} heading />
      </SkeletonArea>
    ) : state.status === 'error' ? (
      <ErrorState
        status="Couldn’t load"
        title={state.error.kind === 'notMember' ? 'Rides aren’t available' : 'Rides didn’t load'}
        description={state.error.message}
        onRetry={retry}
      />
    ) : filtered ? (
      <StateMessage
        testID="feed-no-results"
        pill={{ label: '0 matching rides' }}
        title="No rides found"
        description="No rides match the route and time you searched for. Try a nearby pickup or another departure time."
      >
        <SummaryCard title="Your search" rows={searchSummaryRows(filters)} />
        <View style={styles.actions}>
          <Button label="Clear filters" onPress={clearFilters} />
          <Button label="Change search" variant="secondary" onPress={changeSearch} />
        </View>
      </StateMessage>
    ) : (
      <EmptyState
        title="No rides yet"
        description={`No open rides are shared with ${name} right now. Post one and members can request to join.`}
        action={{ label: 'Create Ride', onPress: () => navigation.navigate('CreateRide') }}
      />
    );

  const footer =
    state.status !== 'ready' ? undefined : state.loadingMore ? (
      // Below the loaded rides, so the list above doesn't move.
      <SkeletonArea label="Loading more rides…" testID="feed-loading-more">
        <ListSkeleton row="ride" count={2} />
      </SkeletonArea>
    ) : state.moreError ? (
      <View style={styles.moreError}>
        <AppText variant="caption" color="danger">
          {state.moreError.message}
        </AppText>
        <Button label="Load more rides" variant="secondary" onPress={() => void loadMore()} />
      </View>
    ) : undefined;

  return (
    <Screen
      testID="community-rides-screen"
      scroll={false}
      header={header}
      contentStyle={styles.content}
    >
      <FlatList
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={({ item }) =>
          item.kind === 'heading' ? (
            <AppText variant="subtitle" color="secondary" style={styles.dayHeading}>
              {item.label}
            </AppText>
          ) : (
            <View style={styles.rideItem}>
              <RideCard
                origin={item.ride.origin}
                destination={item.ride.destination}
                departureLabel={formatDeparture(item.ride.departure)}
                capacityLabel={seatsLine(item.ride.seatsLimit, item.ride.filledSeats)}
                detailLabel={[
                  fareSplitLine(item.ride.splitMethod, item.ride.rideType),
                  joinNames(item.ride.audienceNames),
                ]
                  .filter(Boolean)
                  .join(' · ')}
                hostName={item.ride.creatorName}
                hostAvatar={
                  item.ride.creatorPhotoUrl ? { uri: item.ride.creatorPhotoUrl } : undefined
                }
                hostDetail={item.ride.isCreator ? 'Your ride' : undefined}
                accent={
                  seatsLeft(item.ride.seatsLimit, item.ride.filledSeats) <= 1 ? 'attention' : 'open'
                }
                onPress={() => navigation.navigate('RideDetail', { rideId: item.ride.id })}
              />
              <Divider />
            </View>
          )
        }
        ListHeaderComponent={tools}
        ListEmptyComponent={emptyContent}
        ListFooterComponent={footer}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={state.status === 'ready' && state.refreshing}
            onRefresh={refresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.gutter - (sizes.minTouchTarget - sizes.listIcon) / 2,
    paddingTop: spacing.xl,
    paddingBottom: spacing.md,
  },
  identity: { flex: 1, gap: spacing.xs },
  iconButton: {
    width: sizes.minTouchTarget,
    height: sizes.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0 },
  list: {
    flexGrow: 1,
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  tools: { gap: spacing.xl, paddingTop: spacing.md, paddingBottom: spacing.md },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  filters: { gap: spacing.md },
  dayHeading: { paddingTop: spacing.md },
  rideItem: { gap: spacing.lg },
  actions: { gap: spacing.lg },
  moreError: { gap: spacing.md, paddingTop: spacing.md },
});
