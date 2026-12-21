import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Divider, EmptyState, Screen } from '../../components';
import { firstNameOf, greetingFor } from '../../features/onboarding/greeting';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import type { MainTabScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

/**
 * Home (Figma 2:26). The greeting uses the signed-in user's profile. Community membership
 * arrives with Task 03, so the list shows an empty state rather than sample communities.
 */
export function HomeScreen({ navigation }: MainTabScreenProps<'Home'>) {
  const { state } = useOnboarding();
  const name =
    state.status === 'ready' ? firstNameOf(state.snapshot.profile?.displayName ?? '') : '';
  const greeting = `${greetingFor(new Date())} 👋`;

  return (
    <Screen
      testID="home-screen"
      edges={['top']}
      footer={
        <Button
          label="Create Ride"
          leading={<Ionicons name="add" size={18} color={colors.textOnPrimary} />}
          onPress={() => navigation.navigate('ComingSoon', { feature: 'createRide' })}
        />
      }
    >
      <AppText variant="greeting" accessibilityRole="header" style={styles.greeting}>
        {name ? `${greeting}\n${name}` : greeting}
      </AppText>
      <View style={styles.section}>
        <AppText variant="section" accessibilityRole="header">
          My Communities
        </AppText>
        <Divider />
        <EmptyState
          title="No communities yet"
          description="Communities you join will appear here."
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  greeting: { marginTop: spacing.md },
  section: { gap: spacing.xxl },
});
