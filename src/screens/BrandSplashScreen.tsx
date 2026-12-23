import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../components';
import { colors, spacing } from '../theme';

const ILLUSTRATION_ASPECT_RATIO = 390 / 336;

/**
 * Splash (Figma 2:2). Shown while the stored Supabase session is restored and the
 * onboarding state loads, so the brand moment covers real work instead of a timer.
 */
export function BrandSplashScreen() {
  const insets = useSafeAreaInsets();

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
        accessibilityLabel="VROAM. Travel together. Save more. Trust your community. Loading."
      >
        <Image
          source={require('../../assets/images/vroam-pin.png')}
          style={styles.pin}
          resizeMode="contain"
        />
        <AppText variant="brand" color="onPrimary" align="center">
          VROAM
        </AppText>
        <AppText variant="tagline" color="onPrimary" align="center">
          {'Travel together.\nSave more.\nTrust your community.'}
        </AppText>
        <ActivityIndicator color={colors.textOnPrimary} style={styles.spinner} />
      </View>
      <View style={styles.illustrationArea}>
        <Image
          testID="splash-illustration"
          source={require('../../assets/images/splash-community.png')}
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
  spinner: { marginTop: spacing.xs },
  illustrationArea: { flex: 1, justifyContent: 'flex-end', overflow: 'hidden' },
  // `height: 'auto'` lets the aspect ratio set the height. Without it, React Native keeps the
  // image file's own height (1008) and widens the image to match, zooming it in (VROAM-20).
  illustration: { width: '100%', height: 'auto', aspectRatio: ILLUSTRATION_ASPECT_RATIO },
});
