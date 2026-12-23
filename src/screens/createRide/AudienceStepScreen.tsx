import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppBar,
  AppText,
  Avatar,
  Button,
  Checkbox,
  EmptyState,
  ErrorState,
  ListSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import { useMyCommunities } from '../../features/communities/CommunitiesProvider';
import { validateAudience } from '../../features/rides/rideDraft';
import { useCreateRide } from '../../features/rides/RidesProvider';
import type { CreateRideScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

const AUDIENCE_CREST = 20;

/**
 * Step 1 (Figma 2:34): choose which of the user's active communities can see the ride.
 * Pending, rejected and left communities are not offered; the server re-checks membership
 * when the ride is posted.
 */
export function AudienceStepScreen({ navigation }: CreateRideScreenProps<'Audience'>) {
  const { draft, update } = useCreateRide();
  const { state, refresh, reload } = useMyCommunities();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const active =
    state.status === 'ready'
      ? state.communities.filter((c) => c.membershipStatus === 'active')
      : [];
  const pendingCount =
    state.status === 'ready'
      ? state.communities.filter((c) => c.membershipStatus === 'pending').length
      : 0;
  // Drop selections that are no longer active memberships (e.g. left in another screen).
  const selected = draft.communityIds.filter((id) => active.some((c) => c.id === id));

  const toggle = (id: string) => {
    setError(null);
    update({
      communityIds: selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id],
    });
  };

  const next = () => {
    const problem = validateAudience(selected);
    if (problem) {
      setError(problem);
      return;
    }
    update({
      communityIds: selected,
      audienceNames: active.filter((c) => selected.includes(c.id)).map((c) => c.name),
    });
    navigation.navigate('Details');
  };

  const count = selected.length;

  return (
    <Screen
      testID="create-ride-audience-screen"
      header={<AppBar title="Step 1 of 3 · Audience" onBack={navigation.goBack} />}
      footer={
        <Button
          label="Next: Ride details"
          onPress={next}
          disabled={state.status !== 'ready' || active.length === 0}
        />
      }
    >
      <View style={styles.heading}>
        <AppText variant="heading" accessibilityRole="header">
          Who should see this ride?
        </AppText>
        <AppText variant="subtitle" color="secondary">
          Select the communities you want to share with. Only current members of those communities
          can see this ride.
        </AppText>
      </View>

      {state.status === 'loading' ? (
        <SkeletonArea label="Loading your communities…" testID="audience-loading">
          <ListSkeleton row="audience" count={3} dividers="none" />
        </SkeletonArea>
      ) : state.status === 'error' ? (
        <ErrorState
          status="Couldn’t load"
          title="Your communities didn’t load"
          description={state.error.message}
          onRetry={() => void reload()}
        />
      ) : active.length === 0 ? (
        <EmptyState
          title="Join a community first"
          description="Rides are shared with communities you’re an active member of."
          action={{ label: 'Find communities', onPress: () => navigation.navigate('Communities') }}
        />
      ) : (
        <View>
          {active.map((community) => {
            const checked = selected.includes(community.id);
            return (
              <Pressable
                key={community.id}
                accessibilityRole="checkbox"
                accessibilityLabel={community.name}
                accessibilityState={{ checked }}
                onPress={() => toggle(community.id)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <Avatar
                  size={AUDIENCE_CREST}
                  name={community.name}
                  source={community.logoUrl ? { uri: community.logoUrl } : undefined}
                />
                <AppText variant="label" style={styles.name} numberOfLines={2}>
                  {community.name}
                </AppText>
                <Checkbox checked={checked} />
              </Pressable>
            );
          })}
        </View>
      )}

      {state.status === 'ready' && active.length > 0 ? (
        <AppText
          variant="subtitle"
          color={error ? 'danger' : 'secondary'}
          accessibilityLiveRegion="polite"
        >
          {error ??
            (count === 0
              ? 'No communities selected yet.'
              : `${count} ${count === 1 ? 'community' : 'communities'} selected. You’ll review this audience before posting.`)}
        </AppText>
      ) : null}
      {pendingCount > 0 ? (
        <AppText variant="caption" color="secondary">
          Communities waiting for approval can’t be chosen until you’re accepted.
        </AppText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: 44,
    paddingHorizontal: 2,
  },
  name: { flex: 1 },
  pressed: { backgroundColor: colors.surfaceMuted },
});
