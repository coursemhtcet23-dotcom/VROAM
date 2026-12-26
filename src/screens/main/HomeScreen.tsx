import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppText,
  Button,
  CommunityRow,
  Divider,
  EmptyState,
  ErrorState,
  ListSkeleton,
  Screen,
  SkeletonArea,
} from '../../components';
import { useMyCommunities } from '../../features/communities/CommunitiesProvider';
import { useLiveRefresh } from '../../features/live/LiveProvider';
import { myCommunitySubtitle } from '../../features/communities/communityCopy';
import { firstNameOf, greetingFor } from '../../features/onboarding/greeting';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { usePush } from '../../features/push/PushProvider';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import type { MainTabScreenProps } from '../../navigation/types';
import { colors, sizes, spacing } from '../../theme';
import { PushPromptCard } from './PushPromptCard';

/**
 * Home (Figma 2:26). The greeting uses the signed-in user's profile; "My Communities" lists
 * the user's active memberships (with exact member counts) and pending requests from the
 * database, refreshed whenever Home comes into focus. An active community opens its ride
 * feed (2:30); a pending request has no feed yet. The bell count also refreshes when a push
 * arrives while the app is open (VROAM-16), and a one-time card offers push notifications.
 */
export function HomeScreen({ navigation }: MainTabScreenProps<'Home'>) {
  const { state } = useOnboarding();
  const { state: communities, refresh, reload } = useMyCommunities();
  const name =
    state.status === 'ready' ? firstNameOf(state.snapshot.profile?.displayName ?? '') : '';
  const greeting = `${greetingFor(new Date())} 👋`;
  const repository = useRidesRepository();
  const [unread, setUnread] = useState(0);
  const { inboxVersion } = usePush();

  const loadUnread = useCallback(() => {
    let active = true;
    void repository.countUnreadNotifications().then((result) => {
      // The badge is a hint only; without a count the bell still opens the inbox.
      if (active) setUnread(result.ok ? result.data : 0);
    });
    return () => {
      active = false;
    };
  }, [repository]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      return loadUnread();
    }, [refresh, loadUnread]),
  );

  // A new notification while Home is open (VROAM-25): refresh the bell without interrupting.
  useLiveRefresh({ notifications: true }, () => void loadUnread());

  // A push arrived or was opened: refresh the bell without interrupting.
  useEffect(() => {
    if (inboxVersion === 0) return undefined;
    return loadUnread();
  }, [inboxVersion, loadUnread]);

  const openCommunities = () => navigation.navigate('Communities');

  return (
    <Screen
      testID="home-screen"
      edges={['top']}
      footer={
        <Button
          label="Create Ride"
          leading={<Ionicons name="add" size={18} color={colors.textOnPrimary} />}
          onPress={() => navigation.navigate('CreateRide')}
        />
      }
    >
      <View style={styles.header}>
        <AppText variant="greeting" accessibilityRole="header" style={styles.headerText}>
          {name ? `${greeting}\n${name}` : greeting}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
          onPress={() => navigation.navigate('Notifications')}
          hitSlop={spacing.xl}
          style={styles.bell}
          testID="home-bell"
        >
          <Ionicons name="notifications-outline" size={22} color={colors.textPrimary} />
          {unread > 0 ? (
            <View style={styles.badge} testID="home-bell-badge">
              <AppText variant="microStrong" color="onPrimary" maxFontSizeMultiplier={1.2}>
                {unread > 9 ? '9+' : String(unread)}
              </AppText>
            </View>
          ) : null}
        </Pressable>
      </View>
      <PushPromptCard />
      <View style={styles.section}>
        <View style={styles.heading}>
          <AppText variant="section" accessibilityRole="header" style={styles.headingText}>
            My Communities
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="See all communities"
            onPress={openCommunities}
            hitSlop={spacing.xl}
            style={styles.seeAll}
          >
            <AppText variant="subtitleStrong" color="brand">
              See All
            </AppText>
          </Pressable>
        </View>

        {communities.status === 'loading' ? (
          <SkeletonArea label="Loading your communities…" testID="home-communities-loading">
            <ListSkeleton row="community" count={3} dividers="after" />
          </SkeletonArea>
        ) : communities.status === 'error' ? (
          <ErrorState
            status="Couldn’t load"
            title="Your communities didn’t load"
            description={communities.error.message}
            onRetry={() => void reload()}
          />
        ) : communities.communities.length === 0 ? (
          <EmptyState
            title="No communities yet"
            description="Join a community to see and share rides with its members."
            action={{ label: 'Find communities', onPress: openCommunities }}
          />
        ) : (
          <View>
            {communities.communities.map((community) => (
              <Fragment key={community.id}>
                <CommunityRow
                  name={community.name}
                  subtitle={myCommunitySubtitle(community)}
                  crest={community.logoUrl ? { uri: community.logoUrl } : undefined}
                  onPress={
                    community.membershipStatus === 'active'
                      ? () =>
                          navigation.navigate('CommunityRides', {
                            communityId: community.id,
                            name: community.name,
                            logoUrl: community.logoUrl,
                            memberCount: community.activeMemberCount,
                          })
                      : undefined
                  }
                />
                <Divider />
              </Fragment>
            ))}
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, marginTop: spacing.md },
  headerText: { flex: 1 },
  bell: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 4,
    right: 2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  section: { gap: spacing.xxl },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  headingText: { flex: 1 },
  seeAll: { minHeight: sizes.minTouchTarget / 2, justifyContent: 'center' },
});
