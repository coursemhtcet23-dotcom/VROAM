import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { DefaultTheme, NavigationContainer, type Theme } from '@react-navigation/native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { linking } from './navigation/linking';
import { RootNavigator } from './navigation/RootNavigator';
import { resolveNavigationPreview } from './navigation/session';
import { colors } from './theme';

void SplashScreen.preventAutoHideAsync();

const navigationTheme: Theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.primary,
    background: colors.surface,
    card: colors.surface,
    text: colors.textPrimary,
    border: colors.border,
  },
};

// Auth is not implemented yet (Task 02): the app always starts signed out, except for the
// development-only layout preview documented in .env.example.
const sessionStatus = resolveNavigationPreview(process.env.EXPO_PUBLIC_NAV_PREVIEW, __DEV__);

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const ready = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (fontError && __DEV__) {
      // Falls back to the platform font; the UI stays usable.
      console.warn('Inter font failed to load; using the system font.', fontError);
    }
    if (ready) {
      void SplashScreen.hideAsync();
    }
  }, [ready, fontError]);

  if (!ready) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <NavigationContainer linking={linking} theme={navigationTheme}>
        <RootNavigator sessionStatus={sessionStatus} />
      </NavigationContainer>
      <StatusBar style="dark" />
    </SafeAreaProvider>
  );
}
