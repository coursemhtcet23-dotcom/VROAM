import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { Fragment, useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppText,
  Button,
  CommunityRow,
  Divider,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
} from '../../components';
import { useMyCommunities } from '../../features/communities/CommunitiesProvider';
import { myCommunitySubtitle } from '../../features/communities/communityCopy';
import { firstNameOf, greetingFor } from '../../features/onboarding/greeting';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import type { MainTabScreenProps } from '../../navigation/types';
import { colors, sizes, spacing } from '../../theme';

/**
 * Home (Figma 2:26). The greeting uses the signed-in user's profile; "My Communities" lists
 * the user's active memberships (with exact member counts) and pending requests from the
 * database, refreshed whenever Home comes into focus. An active community opens its ride
 * feed (2:30); a pending request has no feed yet.
 */
export function HomeScreen({ navigation }: MainTabScreenProps<'Home'>) {
  const { state } = useOnboarding();
  const { state: communities, refresh, reload } = useMyCommunities();
  const name =
    state.status === 'ready' ? firstNameOf(state.snapshot.profile?.displayName ?? '') : '';
  const greeting = `${greetingFor(new Date())} 👋`;

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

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
      <AppText variant="greeting" accessibilityRole="header" style={styles.greeting}>
        {name ? `${greeting}\n${name}` : greeting}
      </AppText>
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
          <LoadingState label="Loading your communities…" />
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
  greeting: { marginTop: spacing.md },
  section: { gap: spacing.xxl },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  headingText: { flex: 1 },
  seeAll: { minHeight: sizes.minTouchTarget / 2, justifyContent: 'center' },
});
