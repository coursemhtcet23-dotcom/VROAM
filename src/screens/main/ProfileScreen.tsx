import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useState } from 'react';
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
import { useAccountAccess } from '../../features/admin/AdminProvider';
import { useAuth } from '../../features/auth/AuthProvider';
import { openPrivacyPolicy } from '../../features/legal/openPrivacyPolicy';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import { usePush } from '../../features/push/PushProvider';
import { useRidesRepository } from '../../features/rides/RidesProvider';
import type { ComingSoonFeature, MainTabScreenProps } from '../../navigation/types';
import { PRIVACY_POLICY_URL } from '../../config/app';
import { sizes, spacing } from '../../theme';

/** Saved places and settings have no data model or approved scope yet (placeholders). */
const menu: readonly {
  label: string;
  icon: IconName;
  target: ComingSoonFeature | 'communities' | 'rides' | 'payments' | 'phone' | 'upi';
}[] = [
  { label: 'My Rides', icon: 'person-outline', target: 'rides' },
  { label: 'Payment History', icon: 'wallet-outline', target: 'payments' },
  { label: 'Phone number', icon: 'call-outline', target: 'phone' },
  { label: 'UPI ID', icon: 'card-outline', target: 'upi' },
  { label: 'Saved Places', icon: 'location-outline', target: 'savedPlaces' },
  { label: 'My Communities', icon: 'chatbubble-outline', target: 'communities' },
  { label: 'Settings', icon: 'settings-outline', target: 'settings' },
];

/**
 * Profile (Figma 2:82). Shows the signed-in user's own profile and how many rides they have
 * completed, counted by the database. "Payment Reliability" has no agreed definition and is
 * not shown; ratings are out of MVP scope.
 */
export function ProfileScreen({ navigation }: MainTabScreenProps<'Profile'>) {
  const { state: authState, signOut } = useAuth();
  const { state } = useOnboarding();
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [policyError, setPolicyError] = useState(false);

  const profile = state.status === 'ready' ? state.snapshot.profile : null;
  const email = authState.status === 'signedIn' ? authState.session.user.email : undefined;
  const repository = useRidesRepository();
  const [completed, setCompleted] = useState<number | null>(null);
  // Decides only what to show; the admin functions check the role again.
  const { state: accessState } = useAccountAccess();
  const access = accessState.status === 'ready' ? accessState.access : null;
  const { state: pushState } = usePush();

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void repository.countCompletedRides().then((result) => {
        // Leave the line out if the count can't be read; it is not essential to the screen.
        if (active) setCompleted(result.ok ? result.data : null);
      });
      return () => {
        active = false;
      };
    }, [repository]),
  );

  const openItem = (target: (typeof menu)[number]['target']) => {
    switch (target) {
      case 'communities':
        navigation.navigate('Communities');
        return;
      case 'rides':
        navigation.navigate('Rides');
        return;
      case 'payments':
        navigation.navigate('PaymentHistory');
        return;
      case 'phone':
        navigation.navigate('PhoneNumber');
        return;
      case 'upi':
        navigation.navigate('UpiId');
        return;
      default:
        navigation.navigate('ComingSoon', { feature: target });
    }
  };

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
          {completed !== null ? (
            <AppText variant="subtitleStrong" color="success" testID="profile-completed-rides">
              {completed === 1 ? '1 completed ride' : `${completed} completed rides`}
            </AppText>
          ) : null}
          {email ? (
            <AppText variant="subtitle" color="secondary" numberOfLines={1}>
              {email}
            </AppText>
          ) : null}
        </View>
      </View>
      {access && access.accountStatus !== 'active' ? (
        <InfoPanel
          testID="profile-account-restricted"
          tone="danger"
          title="Your account is restricted"
          message="You can’t post rides, request seats or join communities right now. Rides you’re already on, and their payments, still work. Contact the VROAM team if you think this is a mistake."
        />
      ) : null}
      <Divider />
      <View>
        {access?.staffRole ? (
          <View>
            <ListRow
              label="Admin tools"
              icon="shield-checkmark-outline"
              onPress={() => navigation.navigate('Admin')}
            />
            <Divider />
          </View>
        ) : null}
        {menu.map((item) => (
          <View key={item.target}>
            <ListRow label={item.label} icon={item.icon} onPress={() => openItem(item.target)} />
            <Divider />
          </View>
        ))}
        {pushState.supported ? (
          <View>
            <ListRow
              label="Push notifications"
              icon="notifications-outline"
              onPress={() => navigation.navigate('PushNotifications')}
            />
            <Divider />
          </View>
        ) : null}
        <ListRow
          label="Privacy policy"
          icon="document-text-outline"
          accessibilityHint="Opens the VROAM privacy policy in a browser."
          onPress={() => {
            setPolicyError(false);
            void openPrivacyPolicy().then((opened) => setPolicyError(!opened));
          }}
        />
        <Divider />
        <ListRow
          label="Delete account"
          icon="trash-outline"
          onPress={() => navigation.navigate('DeleteAccount')}
        />
        <Divider />
      </View>
      {policyError ? (
        <InfoPanel
          tone="danger"
          live
          title="Couldn’t open the privacy policy"
          message={`Visit ${PRIVACY_POLICY_URL} in your browser.`}
        />
      ) : null}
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
