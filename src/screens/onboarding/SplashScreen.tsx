import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../../components';
import type { OnboardingScreenProps } from '../../navigation/types';
import { colors, spacing } from '../../theme';

/** How long the brand splash shows before moving to sign-in. */
export const SPLASH_DURATION_MS = 1500;

const ILLUSTRATION_ASPECT_RATIO = 390 / 336;

/** Splash (Figma 2:2). Presentational: advances to sign-in after a short brand moment. */
export function SplashScreen({ navigation }: OnboardingScreenProps<'Splash'>) {
  const insets = useSafeAreaInsets();

  useEffect(() => {
    const timer = setTimeout(() => navigation.replace('SignIn'), SPLASH_DURATION_MS);
    return () => clearTimeout(timer);
  }, [navigation]);

  return (
    <LinearGradient
      colors={colors.splashGradient}
      locations={colors.splashGradientStops}
      style={styles.root}
      testID="splash-screen"
    >
      <StatusBar style="light" />
      <View
        style={[styles.brand, { paddingTop: insets.top + spacing.xxxl }]}
        accessible
        accessibilityRole="header"
        accessibilityLabel="VROAM. Travel together. Save more. Trust your community."
      >
        <Image
          source={require('../../../assets/images/vroam-pin.png')}
          style={styles.pin}
          resizeMode="contain"
        />
        <AppText variant="brand" color="onPrimary" align="center">
          VROAM
        </AppText>
        <AppText variant="tagline" color="onPrimary" align="center">
          {'Travel together.\nSave more.\nTrust your community.'}
        </AppText>
      </View>
      <View style={styles.illustrationArea}>
        <Image
          source={require('../../../assets/images/splash-community.png')}
          style={styles.illustration}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  brand: {
    alignItems: 'center',
    paddingHorizontal: spacing.gutter,
    gap: spacing.xl,
  },
  pin: { width: 101, height: 110, marginBottom: spacing.xs },
  illustrationArea: { flex: 1, justifyContent: 'flex-end', overflow: 'hidden' },
  illustration: { width: '100%', aspectRatio: ILLUSTRATION_ASPECT_RATIO },
});
