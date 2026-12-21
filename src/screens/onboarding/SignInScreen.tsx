import { StyleSheet, View } from 'react-native';

import { AppText, Button, Screen } from '../../components';
import { colors, radius, spacing } from '../../theme';

/**
 * Sign in · Google (Figma 2:6) layout. Google sign-in is implemented in Task 02, so the
 * action is disabled here and nothing pretends to sign the user in.
 */
export function SignInScreen() {
  return (
    <Screen testID="sign-in-screen" contentStyle={styles.content}>
      <AppText variant="heading" accessibilityRole="header">
        Welcome to VROAM
      </AppText>
      <AppText variant="subtitle" color="secondary">
        Sign in with Google to get started. You’ll add your phone number and profile details next.
      </AppText>
      <Button
        label="Continue with Google"
        onPress={() => undefined}
        disabled
        accessibilityHint="Google sign-in is not available in this build yet."
      />
      <AppText variant="micro" color="secondary" align="center">
        Sign-in powered by Supabase Auth
      </AppText>
      <View style={styles.notice} accessible accessibilityRole="text">
        <AppText variant="subtitleStrong" color="brand">
          Not available yet
        </AppText>
        <AppText variant="subtitle">
          Google sign-in will be enabled in an upcoming update. No account is created on this
          screen.
        </AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Figma places the welcome copy 157pt from the frame top (below a 156pt header).
  content: { paddingTop: spacing.xxxl * 4 },
  notice: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    paddingVertical: spacing.xl,
    paddingHorizontal: 14,
    gap: 5,
  },
});
