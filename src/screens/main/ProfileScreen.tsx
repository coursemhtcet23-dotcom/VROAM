import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AppText,
  Avatar,
  Button,
  ConfirmationSheet,
  Divider,
  InfoPanel,
  ListRow,
  Screen,
  type IconName,
} from '../../components';
import { useAuth } from '../../features/auth/AuthProvider';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import type { ComingSoonFeature, MainTabScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';

/** `communities` opens the membership screen; other items are later-task placeholders. */
const menu: readonly {
  label: string;
  icon: IconName;
  target: ComingSoonFeature | 'communities';
}[] = [
  { label: 'My Rides', icon: 'person-outline', target: 'myRides' },
  { label: 'Payment History', icon: 'wallet-outline', target: 'paymentHistory' },
  { label: 'Saved Places', icon: 'location-outline', target: 'savedPlaces' },
  { label: 'My Communities', icon: 'chatbubble-outline', target: 'communities' },
  { label: 'Settings', icon: 'settings-outline', target: 'settings' },
];

/**
 * Profile (Figma 2:82). Shows the signed-in user's own profile. Ride statistics need ride
 * history (later tasks) and are not shown; ratings are out of MVP scope.
 */
export function ProfileScreen({ navigation }: MainTabScreenProps<'Profile'>) {
  const { state: authState, signOut } = useAuth();
  const { state } = useOnboarding();
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const profile = state.status === 'ready' ? state.snapshot.profile : null;
  const email = authState.status === 'signedIn' ? authState.session.user.email : undefined;

  const confirmSignOut = async () => {
    setSigningOut(true);
    const result = await signOut();
    setSigningOut(false);
    setConfirming(false);
    // On success the session ends and the navigator returns to sign-in.
    if (!result.ok) setSignOutError(result.message);
  };

  return (
    <Screen testID="profile-screen" edges={['top']}>
      <View style={styles.identity}>
        <Avatar
          size={sizes.profileAvatar}
          source={profile?.profilePhotoUrl ? { uri: profile.profilePhotoUrl } : undefined}
          name={profile?.displayName}
        />
        <View style={styles.identityText}>
          <AppText variant="name" accessibilityRole="header">
            {profile?.displayName ?? 'Your profile'}
          </AppText>
          {email ? (
            <AppText variant="subtitle" color="secondary" numberOfLines={1}>
              {email}
            </AppText>
          ) : null}
        </View>
      </View>
      <Divider />
      <View>
        {menu.map((item) => (
          <View key={item.target}>
            <ListRow
              label={item.label}
              icon={item.icon}
              onPress={() =>
                item.target === 'communities'
                  ? navigation.navigate('Communities')
                  : navigation.navigate('ComingSoon', { feature: item.target })
              }
            />
            <Divider />
          </View>
        ))}
      </View>
      {signOutError ? (
        <InfoPanel title="Couldn’t sign out" message={signOutError} tone="danger" live />
      ) : null}
      <Button
        label="Sign out"
        variant="secondary"
        onPress={() => {
          setSignOutError(null);
          setConfirming(true);
        }}
      />
      <ConfirmationSheet
        visible={confirming}
        title="Sign out of VROAM?"
        message="You’ll need to sign in with Google again to use VROAM on this device."
        confirmLabel="Sign out"
        confirmVariant="destructive"
        busy={signingOut}
        onConfirm={() => void confirmSignOut()}
        onCancel={() => setConfirming(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, marginTop: spacing.xs },
  identityText: { flex: 1, gap: spacing.xs },
});
