import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Divider, EmptyState, Screen } from '../../components';
import type { MainTabScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

/**
 * Home (Figma 2:26) shell. Community data and the personalised greeting arrive with
 * Tasks 02–04; until then the list shows an empty state instead of sample communities.
 */
export function HomeScreen({ navigation }: MainTabScreenProps<'Home'>) {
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
        Welcome to VROAM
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
