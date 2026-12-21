import { StyleSheet, View } from 'react-native';

import { AppText, Avatar, Divider, ListRow, Screen, type IconName } from '../../components';
import type { ComingSoonFeature, MainTabScreenProps } from '../../navigation/types';
import { sizes, spacing } from '../../theme';

const menu: readonly { label: string; icon: IconName; feature: ComingSoonFeature }[] = [
  { label: 'My Rides', icon: 'person-outline', feature: 'myRides' },
  { label: 'Payment History', icon: 'wallet-outline', feature: 'paymentHistory' },
  { label: 'Saved Places', icon: 'location-outline', feature: 'savedPlaces' },
  { label: 'My Communities', icon: 'chatbubble-outline', feature: 'myCommunities' },
  { label: 'Settings', icon: 'settings-outline', feature: 'settings' },
];

/**
 * Profile (Figma 2:82) shell. Identity and ride statistics need real profile data
 * (Task 02/10), so they are not shown. Ratings are out of MVP scope.
 */
export function ProfileScreen({ navigation }: MainTabScreenProps<'Profile'>) {
  return (
    <Screen testID="profile-screen" edges={['top']}>
      <View style={styles.identity}>
        <Avatar size={sizes.profileAvatar} />
        <View style={styles.identityText}>
          <AppText variant="name" accessibilityRole="header">
            Your profile
          </AppText>
          <AppText variant="subtitle" color="secondary">
            Profile details appear after you sign in.
          </AppText>
        </View>
      </View>
      <Divider />
      <View>
        {menu.map((item) => (
          <View key={item.feature}>
            <ListRow
              label={item.label}
              icon={item.icon}
              onPress={() => navigation.navigate('ComingSoon', { feature: item.feature })}
            />
            <Divider />
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, marginTop: spacing.xs },
  identityText: { flex: 1, gap: spacing.xs },
});
