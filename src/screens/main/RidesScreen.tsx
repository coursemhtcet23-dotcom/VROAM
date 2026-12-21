import { StyleSheet } from 'react-native';

import { AppText, EmptyState, Screen } from '../../components';
import { spacing } from '../../theme';

/** Rides tab shell. Ride lists are implemented in later tasks; no sample rides are shown. */
export function RidesScreen() {
  return (
    <Screen testID="rides-screen" edges={['top']}>
      <AppText variant="greeting" accessibilityRole="header" style={styles.title}>
        Rides
      </AppText>
      <EmptyState title="No rides yet" description="Rides you create or join will appear here." />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: spacing.md },
});
