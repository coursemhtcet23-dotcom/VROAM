import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { AppBar, AppText, Button, InfoPanel, Screen } from '../../components';
import { useOnboarding } from '../../features/onboarding/OnboardingProvider';
import type { SetupScreenProps } from '../../navigation/types';
import { spacing } from '../../theme';

const ILLUSTRATION_ASPECT_RATIO = 230 / 126;

/**
 * You're all set (Figma 2:22). "Go to Home" records completion on the server; the app only
 * moves to Home after that succeeds.
 */
export function SetupCompleteScreen({ navigation }: SetupScreenProps<'SetupComplete'>) {
  const { completeOnboarding } = useOnboarding();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = async () => {
    setSaving(true);
    setError(null);
    const result = await completeOnboarding();
    // On success the onboarding state becomes `complete` and the navigator shows Home.
    if (!result.ok) {
      setSaving(false);
      setError(result.error.message);
    }
  };

  return (
    <Screen
      testID="setup-complete-screen"
      header={<AppBar title="" onBack={saving ? undefined : navigation.goBack} />}
      footer={<Button label="Go to Home" onPress={() => void finish()} loading={saving} />}
    >
      <View style={styles.success}>
        <Image
          testID="setup-complete-illustration"
          source={require('../../../assets/images/onboarding-complete.png')}
          style={styles.illustration}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
        <AppText variant="celebration" color="brand" align="center" accessibilityRole="header">
          All done!
        </AppText>
        <AppText variant="lead" color="secondary" align="center">
          {'You’re ready to travel and\nsave with your community.'}
        </AppText>
      </View>
      {error ? (
        <InfoPanel title="Couldn’t finish setup" message={error} tone="danger" live />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  success: { alignItems: 'center', gap: spacing.lg, marginTop: spacing.xxxl * 2 },
  // `height: 'auto'` keeps the design size (230 × 126); without it the file's own height wins.
  illustration: {
    width: 230,
    maxWidth: '100%',
    height: 'auto',
    aspectRatio: ILLUSTRATION_ASPECT_RATIO,
  },
});
